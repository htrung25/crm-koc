#!/usr/bin/env bash
# Chạy trong job deploy:* (.gitlab/ci/release.yml). Biến lấy từ CI/CD variables
# scope theo environment; SSH_PRIVATE_KEY và SSH_KNOWN_HOSTS là biến kiểu File.
set -euo pipefail

stack="${1:?usage: deploy.sh staging|prod}"
case "$stack" in
  staging) swagger=true ;;
  prod) swagger=false ;;
  *) echo "stack không hợp lệ: $stack" >&2; exit 2 ;;
esac

required=(
  SSH_HOST SSH_USER SSH_PRIVATE_KEY SSH_KNOWN_HOSTS
  DATABASE_USERNAME DATABASE_NAME CORS_ORIGIN
  SOCIAL_OAUTH_CALLBACK_BASE_URL STORAGE_ENDPOINT
  DATABASE_PASSWORD JWT_ACCESS_SECRET JWT_REFRESH_SECRET
  SOCIAL_TOKEN_ENCRYPTION_KEY STORAGE_ACCESS_KEY_ID
  STORAGE_SECRET_ACCESS_KEY STORAGE_BUCKET KYC_ID_HASH_KEY
)
missing=()
for name in "${required[@]}"; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
if [ "${#missing[@]}" -gt 0 ]; then
  printf 'Thiếu CI/CD variable cho %s: %s\n' "$stack" "${missing[*]}" >&2
  exit 1
fi
# Chặn ở đây để pipeline dừng trước khi đụng server; api cũng từ chối boot.
case "$CORS_ORIGIN" in
  *'*'*) echo "CORS_ORIGIN của $stack không được chứa '*'" >&2; exit 1 ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077

cat > "$work/app.env" <<EOF
NODE_ENV=production
PORT=3000
DATABASE_HOST=postgres
DATABASE_PORT=5432
DATABASE_USERNAME=$DATABASE_USERNAME
DATABASE_PASSWORD=$DATABASE_PASSWORD
DATABASE_NAME=$DATABASE_NAME
DATABASE_SSL_ENABLED=false
POSTGRES_USER=$DATABASE_USERNAME
POSTGRES_PASSWORD=$DATABASE_PASSWORD
POSTGRES_DB=$DATABASE_NAME
REDIS_HOST=redis
REDIS_PORT=6379
REDIS_DB=0
REDIS_PASSWORD=${REDIS_PASSWORD:-}
CORS_ORIGIN=$CORS_ORIGIN
CORS_CREDENTIALS=true
INTERNAL_PROXY_SECRET=${INTERNAL_PROXY_SECRET:-}
JWT_ACCESS_SECRET=$JWT_ACCESS_SECRET
JWT_REFRESH_SECRET=$JWT_REFRESH_SECRET
JWT_ACCESS_TTL=${JWT_ACCESS_TTL:-15m}
JWT_REFRESH_TTL=${JWT_REFRESH_TTL:-7d}
JWT_ACCESS_TOKEN_EXPIRES_IN=${JWT_ACCESS_TOKEN_EXPIRES_IN:-15m}
SESSION_TTL_SECONDS=${SESSION_TTL_SECONDS:-604800}
SESSION_ABSOLUTE_TTL_SECONDS=${SESSION_ABSOLUTE_TTL_SECONDS:-604800}
SESSION_MAX_PER_USER=${SESSION_MAX_PER_USER:-10}
SESSION_MAX_PER_ADMIN=${SESSION_MAX_PER_ADMIN:-3}
SESSION_TOUCH_INTERVAL_SECONDS=${SESSION_TOUCH_INTERVAL_SECONDS:-300}
DEVICE_BINDING_ENFORCED=${DEVICE_BINDING_ENFORCED:-false}
OTP_TTL_SECONDS=${OTP_TTL_SECONDS:-300}
OTP_LOCK_TTL_SECONDS=${OTP_LOCK_TTL_SECONDS:-900}
OTP_MAX_ATTEMPTS=${OTP_MAX_ATTEMPTS:-5}
OTP_RESEND_COOLDOWN_SECONDS=${OTP_RESEND_COOLDOWN_SECONDS:-60}
OTP_MAX_RESENDS=${OTP_MAX_RESENDS:-5}
OTP_RESEND_WINDOW_SECONDS=${OTP_RESEND_WINDOW_SECONDS:-3600}
SENDGRID_API_KEY=${SENDGRID_API_KEY:-}
SENDGRID_FROM=${SENDGRID_FROM:-CRM-KOC System <no-reply@crm-koc.asia>}
SYSTEM_CONFIG_CACHE_TTL_SECONDS=${SYSTEM_CONFIG_CACHE_TTL_SECONDS:-300}
SWAGGER_ENABLED=$swagger
SOCIAL_TOKEN_ENCRYPTION_KEY=$SOCIAL_TOKEN_ENCRYPTION_KEY
SOCIAL_OAUTH_CALLBACK_BASE_URL=$SOCIAL_OAUTH_CALLBACK_BASE_URL
TIKTOK_CLIENT_KEY=${TIKTOK_CLIENT_KEY:-}
TIKTOK_CLIENT_SECRET=${TIKTOK_CLIENT_SECRET:-}
STORAGE_ENDPOINT=$STORAGE_ENDPOINT
STORAGE_REGION=${STORAGE_REGION:-auto}
STORAGE_ACCESS_KEY_ID=$STORAGE_ACCESS_KEY_ID
STORAGE_SECRET_ACCESS_KEY=$STORAGE_SECRET_ACCESS_KEY
STORAGE_BUCKET=$STORAGE_BUCKET
KYC_MAX_FILE_SIZE_BYTES=${KYC_MAX_FILE_SIZE_BYTES:-10485760}
KYC_VALIDITY_DAYS=${KYC_VALIDITY_DAYS:-365}
KYC_ID_HASH_KEY=$KYC_ID_HASH_KEY
STORAGE_SWEEP_PENDING_GRACE_MINUTES=${STORAGE_SWEEP_PENDING_GRACE_MINUTES:-60}
KAFKA_ENABLED=${KAFKA_ENABLED:-false}
KAFKA_BROKERS=${KAFKA_BROKERS:-kafka:9092}
KAFKA_PORT=${KAFKA_PORT:-9092}
KAFKA_CLIENT_ID=${KAFKA_CLIENT_ID:-crm-koc-api}
KAFKA_SASL_MECHANISM=${KAFKA_SASL_MECHANISM:-}
KAFKA_USERNAME=${KAFKA_USERNAME:-}
KAFKA_PASSWORD=${KAFKA_PASSWORD:-}
SEPAY_WEBHOOK_API_KEY=${SEPAY_WEBHOOK_API_KEY:-}
SEPAY_BANK_CODE=${SEPAY_BANK_CODE:-}
SEPAY_BANK_ACCOUNT_NUMBER=${SEPAY_BANK_ACCOUNT_NUMBER:-}
EOF
node api/scripts/check-env.js --compare api/.env.example "$work/app.env"

install -m 600 "$SSH_PRIVATE_KEY" "$work/id_deploy"
ssh_opts=(-i "$work/id_deploy" -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$SSH_KNOWN_HOSTS")
remote="$SSH_USER@$SSH_HOST"
root=/srv/crm-koc

ssh "${ssh_opts[@]}" "$remote" "mkdir -p $root/{$stack,api-$stack}"
# tar qua ssh thay cho rsync: image node không có sẵn rsync.
tar -C api/deploy -cf - . | ssh "${ssh_opts[@]}" "$remote" "tar -C $root/api-$stack -xf -"
# Chưa đè .env thật: remote-deploy.sh chỉ thay sau khi kéo được image.
ssh "${ssh_opts[@]}" "$remote" "umask 077 && cat > $root/$stack/.env.next" < "$work/app.env"

# Job token chỉ sống trong lúc job chạy, đủ cho pull và rollback bên dưới.
printf '%s' "$CI_REGISTRY_PASSWORD" | ssh "${ssh_opts[@]}" "$remote" \
  "docker login '$CI_REGISTRY' -u '$CI_REGISTRY_USER' --password-stdin"

tag="sha-$CI_COMMIT_SHORT_SHA"
ssh "${ssh_opts[@]}" "$remote" bash -s -- "$stack" \
  "$CI_REGISTRY_IMAGE/api:$tag" "${KAFKA_STACK_ENABLED:-false}" < api/scripts/remote-deploy.sh
