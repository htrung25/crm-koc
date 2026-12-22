# Backup & khôi phục Postgres — runbook

Cơ chế: `backup.sh` chạy hằng đêm, `pg_dump -Fc` → mã hoá gpg (AES256) → R2.
Mỗi lần xong thì ping uptime-kuma; thiếu ping là có cảnh báo. RPO tối đa 24h.

Không có secret nào trong tài liệu này. Mọi giá trị nhạy cảm nằm ở
`/srv/crm-koc/backup/` trên VPS (chmod 600, provision thủ công).

## Cài đặt một lần trên VPS

1. **R2:** tạo bucket riêng (vd `crm-koc-db-backup`), **không** dùng chung bucket
   KYC. Tạo API token *Object Read & Write* chỉ cho bucket này. Thêm lifecycle
   rule xoá object sau 30 ngày.
2. **Cấu hình.** `/srv/crm-koc` thuộc root và `deploy` không có sudo, nên tạo
   thư mục bằng user `ubuntu`:
   `sudo install -d -m 700 -o deploy -g deploy /srv/crm-koc/backup`. Phần còn
   lại chạy bằng `deploy`. Giá trị không có dấu nháy, không có dấu cách — file
   vừa bị `docker --env-file` đọc vừa bị bash source:
   ```bash
   cat > /srv/crm-koc/backup/.env <<'EOF'
   BACKUP_BUCKET=crm-koc-db-backup
   RCLONE_CONFIG_R2_TYPE=s3
   RCLONE_CONFIG_R2_PROVIDER=Cloudflare
   RCLONE_CONFIG_R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
   RCLONE_CONFIG_R2_ACCESS_KEY_ID=...
   RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=...
   RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
   KUMA_PUSH_URL_STAGING=http://127.0.0.1:3003/api/push/<token>
   KUMA_PUSH_URL_PROD=
   EOF
   openssl rand -base64 48 | tr -d '\n' > /srv/crm-koc/backup/passphrase
   chmod 600 /srv/crm-koc/backup/.env /srv/crm-koc/backup/passphrase
   ```
3. **Chép `passphrase` ra ngoài VPS** (password manager). Mất VPS + mất file này
   = backup trên R2 thành rác.
4. **Uptime-kuma:** tạo monitor kiểu *Push*, heartbeat interval 25h, dán URL vào
   `KUMA_PUSH_URL_<STACK>` **bỏ phần `?status=up&msg=OK&ping=`** (script tự thêm;
   giữ lại thì `&` làm biến rỗng khi source, không ping được).
5. **Gỡ cron cũ hỏng** (cần sudo): `sudo rm /etc/cron.d/crm-koc-backup`.
6. **Cron** — `crontab -e` bằng user `deploy`:
   ```cron
   15 3 * * *  bash /srv/crm-koc/api-staging/postgres/backup.sh staging >> /srv/crm-koc/backup/staging.log 2>&1
   45 3 * * 0  bash /srv/crm-koc/api-staging/postgres/backup.sh staging verify >> /srv/crm-koc/backup/staging.log 2>&1
   ```
   Prod: thêm hai dòng tương tự với `api-prod` / `prod` sau lần deploy prod đầu.
7. Chạy tay một lần `backup.sh staging` rồi `backup.sh staging verify`.

## Trước khi khôi phục

Bạn cần SSH vào VPS bằng user `deploy`, cùng `/srv/crm-koc/backup/{.env,passphrase}`.
Mất cả VPS thì lấy passphrase từ bản sao ngoài băng.

**Mất `SOCIAL_TOKEN_ENCRYPTION_KEY` thì social token trong DB không giải mã lại
được, dù DB khôi phục hoàn hảo.** Giữ bản sao ngoài băng cùng passphrase.

```bash
STACK=prod                                  # hoặc staging
PG=crm-koc-${STACK}-db-postgres-1
ENV=/srv/crm-koc/${STACK}/.env
B=/srv/crm-koc/backup
api() { cd /srv/crm-koc/api-${STACK} && docker compose --env-file $ENV --env-file .env.deploy \
  -f compose.api.base.yml -f compose.api.${STACK}.yml "$@"; }
```

Chọn file backup: bản ở máy `ls -1t $B/$STACK/`, hoặc trên R2:

```bash
docker run --rm --env-file $B/.env rclone/rclone:1.68 lsf r2:crm-koc-db-backup/$STACK/
docker run --rm --user "$(id -u):$(id -g)" --env-file $B/.env -v $B/$STACK:/data \
  rclone/rclone:1.68 copyto r2:crm-koc-db-backup/$STACK/<file> /data/<file>
FILE=$B/$STACK/<file>
dec() { gpg --batch --quiet --pinentry-mode loopback --passphrase-file $B/passphrase --decrypt < "$FILE"; }
```

## Kịch bản A — Xoá nhầm dữ liệu, VPS còn sống

**Không** restore đè DB đang chạy. Restore vào DB phụ, lấy phần cần, rồi nạp ngược.

```bash
docker exec $PG sh -c 'createdb -U "$POSTGRES_USER" recovery'
dec | docker exec -i $PG sh -c 'pg_restore -U "$POSTGRES_USER" -d recovery --no-owner --no-acl'
# So sánh / copy bảng cần từ DB recovery sang DB thật, rồi:
docker exec $PG sh -c 'dropdb -U "$POSTGRES_USER" recovery'
```

## Kịch bản B — DB hỏng, VPS còn sống

```bash
api stop api api-worker
docker exec $PG sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
dec | docker exec -i $PG sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error'
api up -d   # api-migrate chạy trước: lên migration còn thiếu so với image hiện tại
```

Nếu volume Postgres hỏng hẳn (container không lên): `docker compose ... -f
services/compose.db.yml -f services/compose.db.${STACK}.yml -p crm-koc-${STACK}-db down`, `docker volume rm
crm-koc-${STACK}-db_postgres-data`, `up -d` lại để có cluster rỗng, rồi làm như trên.

### Xác minh trước khi mở lại

```bash
docker exec $PG sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from accounts"'
docker exec $PG sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select max(created_at) from audit_logs"'
```

`max(created_at)` cho biết **RPO thực tế** của lần khôi phục này. Ghi lại.

## Kịch bản C — Mất cả VPS

1. Dựng VPS mới, cài Docker, tạo user `deploy`, provision lại `/srv/crm-koc/backup/`
   từ bản sao ngoài băng (bước 2 phần cài đặt; R2 token tạo mới được).
2. Cập nhật `SSH_HOST` / `SSH_KNOWN_HOSTS` trong GitHub: Settings > Environments > production > secrets.
3. Actions > release > run của tag `v*` gần nhất > Re-run all jobs (run quá
   30 ngày thì push tag `v*` mới): job dựng Postgres rỗng + app.
4. Làm kịch bản B với file tải từ R2.
5. Trỏ DNS sang IP mới, phát hành lại cert, cài lại cron.

## Sự cố thường gặp

- **Kuma báo thiếu heartbeat:** `tail -50 /srv/crm-koc/backup/staging.log`.
- **`gpg: decryption failed: Bad session key`:** sai passphrase.
- **rclone `AccessDenied`:** token R2 hết hạn/bị revoke hoặc sai bucket.
- **Disk đầy:** bản local chỉ giữ 3; kiểm `docker system df` trước.

## Diễn tập

Backup chưa từng khôi phục thì chưa phải backup. `verify` chạy hằng tuần (cron
trên) chỉ chứng minh file trên R2 giải mã + restore được. Kịch bản C trên máy
sạch phải làm tay định kỳ — đó là cách duy nhất đo được RTO.
