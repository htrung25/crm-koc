#!/usr/bin/env bash
# Chạy trên VPS qua `ssh bash -s` từ api/scripts/deploy.sh.
set -euo pipefail

stack="$1"
api_tag_ref="$2"
kafka_stack="${3:-false}"
root=/srv/crm-koc
env_dir="$root/$stack"
api_dir="$root/api-$stack"

# Kéo trước khi đụng vào gì: image chưa được build (commit chưa qua staging)
# thì dừng ở đây, stack đang chạy nguyên vẹn.
docker pull -q "$api_tag_ref"

# Chốt sang digest: tag ghi đè được, digest thì không.
api_image=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$api_tag_ref" \
  | grep -m1 "^${api_tag_ref%:*}@")
echo "api: $api_tag_ref -> $api_image"

# Rollback chỉ lùi image, không lùi schema: phải có bản backup trước khi
# api-migrate chạy. Lần deploy đầu chưa có Postgres thì bỏ qua.
if docker inspect "crm-koc-${stack}-db-postgres-1" > /dev/null 2>&1; then
  backup_log="$root/backup/$stack.log"
  bash "$api_dir/postgres/backup.sh" "$stack" < /dev/null >> "$backup_log" 2>&1 \
    || { echo "backup trước migration lỗi, dừng deploy. Xem $backup_log trên VPS" >&2; exit 1; }
  echo "đã backup $stack trước migration"
fi

mv "$env_dir/.env.next" "$env_dir/.env"
chmod 600 "$env_dir/.env"
docker network inspect "${stack}_internal" > /dev/null 2>&1 \
  || docker network create "${stack}_internal"

STACK="$stack" docker compose \
  --env-file "$env_dir/.env" \
  -f "$api_dir/services/compose.db.yml" \
  -f "$api_dir/services/compose.db.$stack.yml" \
  -p "crm-koc-${stack}-db" up -d

kafka_compose() {
  STACK="$stack" docker compose \
    -f "$api_dir/services/compose.kafka.yml" \
    -p "crm-koc-${stack}-kafka" "$@"
}
if [ "$kafka_stack" = "true" ]; then
  kafka_compose up -d
else
  kafka_compose down || true
fi

api_compose() {
  APP_ENV_FILE="$env_dir/.env" STACK="$stack" docker compose \
    --env-file "$env_dir/.env" --env-file "$api_dir/.env.deploy" \
    -f "$api_dir/compose.api.base.yml" \
    -f "$api_dir/compose.api.$stack.yml" "$@"
}
# Script này được đọc từ stdin (`ssh bash -s`). `compose exec` vẫn gắn stdin dù
# có -T, thiếu </dev/null là nó nuốt phần script còn lại: bash gặp EOF, thoát 0
# mà chưa ghi .last-good-image.
ready() {
  api_compose exec -T "$1" node -e \
    "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
    < /dev/null
}

# .last-good-image giữ nguyên image ref (đã có digest). File .last-good cũ chỉ
# chứa tag GHCR nên không dùng lại.
rollback() {
  # Log CI là public mà log app có OTP/email: giữ lại trên VPS, không in ra.
  (umask 077 && api_compose logs --tail 200 api api-worker api-migrate \
    > "$api_dir/last-failed.log" 2>&1) || true
  echo "deploy lỗi, xem $api_dir/last-failed.log trên VPS" >&2
  if [ -n "${previous:-}" ]; then
    printf 'API_IMAGE=%s\nSTACK=%s\n' "$previous" "$stack" > "$api_dir/.env.deploy"
    api_compose up -d --remove-orphans
  fi
  exit 1
}

previous=$(cat "$api_dir/.last-good-image" 2>/dev/null || true)
printf 'API_IMAGE=%s\nSTACK=%s\n' "$api_image" "$stack" > "$api_dir/.env.deploy"
chmod 600 "$api_dir/.env.deploy"
api_compose up -d --remove-orphans || rollback
deadline=$((SECONDS + 90))
until ready api && ready api-worker; do
  [ "$SECONDS" -lt "$deadline" ] || rollback
  sleep 3
done
printf '%s\n' "$api_image" > "$api_dir/.last-good-image"

keep_ids=$({ cat "$root"/api-*/.last-good-image 2>/dev/null; printf '%s\n' "$previous"; } \
  | grep . | xargs docker image inspect --format '{{.Id}}' 2>/dev/null || true)
docker images --no-trunc --format '{{.ID}}' "${api_tag_ref%:*}" | sort -u \
  | grep -vxF "${keep_ids:-none}" | xargs -r docker rmi -f > /dev/null 2>&1 || true
docker image prune -f > /dev/null
