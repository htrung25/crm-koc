#!/usr/bin/env bash
# Backup Postgres của một stack lên R2. Chạy bằng crontab của user deploy, xem
# RESTORE.md. Chỉ đọc cấu hình trong /srv/crm-koc/backup/, không source .env
# của app (giá trị như SENDGRID_FROM có <> làm bash vấp).
#   backup.sh staging          dump + mã hoá + upload + ping uptime-kuma
#   backup.sh staging verify   tải bản mới nhất về, restore vào container tạm
# ponytail: pg_dump hằng đêm => RPO tới 24h. Cần PITR thì chuyển pgBackRest + WAL.
set -euo pipefail

stack="${1:?usage: backup.sh staging|prod [verify]}"
mode="${2:-backup}"
conf_dir="${BACKUP_CONF_DIR:-/srv/crm-koc/backup}"
local_dir="$conf_dir/$stack"
pg="crm-koc-${stack}-db-postgres-1"
keep_local=3

if grep -q '&' "$conf_dir/.env"; then
  echo "cảnh báo: $conf_dir/.env có '&' — URL kuma phải bỏ phần ?status=..." >&2
fi
set -a
. "$conf_dir/.env"
set +a
: "${BACKUP_BUCKET:?BACKUP_BUCKET chưa đặt trong $conf_dir/.env}"
umask 077

# rclone chạy qua docker để VPS không phải cài thêm gì. $1 là thư mục mount vào /data.
rclone() {
  local dir="$1"
  shift
  docker run --rm --user "$(id -u):$(id -g)" --env-file "$conf_dir/.env" \
    -v "$dir:/data" rclone/rclone:1.68 "$@"
}

gpg_sym() {
  gpg --batch --yes --quiet --pinentry-mode loopback \
    --passphrase-file "$conf_dir/passphrase" "$@"
}

backup() {
  mkdir -p "$local_dir"
  trap 'rm -f "$local_dir"/*.part' EXIT
  local name="$stack-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"

  # -Fc đã nén sẵn và chạy trong một snapshot nhất quán. Dump bằng pg_dump trong
  # chính container nên luôn khớp major version của server.
  docker exec "$pg" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
    | gpg_sym --symmetric --cipher-algo AES256 --compress-algo none \
    > "$local_dir/$name.part"
  mv "$local_dir/$name.part" "$local_dir/$name"

  rclone "$local_dir" copyto "/data/$name" "r2:$BACKUP_BUCKET/$stack/$name"

  # Giữ vài bản ở máy để restore nhanh; hạn giữ trên R2 do lifecycle rule lo.
  ls -1t "$local_dir"/*.dump.gpg | tail -n +$((keep_local + 1)) \
    | while read -r old; do rm -f "$old"; done

  local var
  var="KUMA_PUSH_URL_$(printf '%s' "$stack" | tr '[:lower:]' '[:upper:]')"
  if [ -n "${!var:-}" ]; then
    curl -fsS -m 10 -o /dev/null "${!var}?status=up&msg=$name" \
      || echo "backup xong nhưng ping uptime-kuma lỗi" >&2
  fi
  echo "ok: r2:$BACKUP_BUCKET/$stack/$name"
}

verify() {
  # work/drill không để local: trap EXIT chạy sau khi hàm trả về.
  local latest
  work=$(mktemp -d)
  drill="crm-koc-drill-$stack"
  trap 'docker rm -f "$drill" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

  latest=$(rclone "$work" lsf "r2:$BACKUP_BUCKET/$stack/" | sort | tail -n 1)
  [ -n "$latest" ] || { echo "không có bản backup nào của $stack trên R2" >&2; exit 1; }
  rclone "$work" copyto "r2:$BACKUP_BUCKET/$stack/$latest" "/data/$latest"

  docker rm -f "$drill" >/dev/null 2>&1 || true
  docker run -d --name "$drill" -e POSTGRES_PASSWORD=drill postgres:18-bookworm >/dev/null
  # Lúc initdb, server tạm chỉ nghe unix socket: đợi qua TCP mới chắc đã lên thật.
  local deadline=$((SECONDS + 60))
  until docker exec "$drill" psql -U postgres -h 127.0.0.1 -c 'select 1' >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || { echo "postgres tạm không lên" >&2; exit 1; }
    sleep 1
  done

  gpg_sym --decrypt < "$work/$latest" \
    | docker exec -i "$drill" pg_restore -U postgres -d postgres --no-owner --no-acl --exit-on-error
  echo "restore ok: $latest"
  docker exec "$drill" psql -U postgres -tAc \
    "select 'accounts=' || count(*) from accounts union all
     select 'audit_logs max=' || coalesce(max(created_at)::text, '-') from audit_logs"
}

case "$mode" in
  backup) backup ;;
  verify) verify ;;
  *) echo "mode không hợp lệ: $mode" >&2; exit 2 ;;
esac
