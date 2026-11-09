import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWithdrawalProcessingAndLimits1794228600000 implements MigrationInterface {
  name = 'AddWithdrawalProcessingAndLimits1794228600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // processing_started_at: lúc admin nhận lệnh, mốc đếm hạn xử lý. Không dùng
    // reviewed_at vì complete/reject ghi đè. processing_reminded_at: lần gửi
    // cảnh báo quá hạn gần nhất, để mỗi giờ chỉ gửi một lần.
    await queryRunner.query(`
      ALTER TABLE "withdrawals"
        ADD COLUMN "processing_started_at"  timestamptz,
        ADD COLUMN "processing_reminded_at" timestamptz,
        ADD CONSTRAINT "CHK_withdrawals_processing_needs_started_at"
          CHECK ("status" <> 2 OR "processing_started_at" IS NOT NULL)
    `);

    // Mỗi account tối đa 1 lệnh PENDING/PROCESSING. Staging có account đang
    // mở ≥ 2 lệnh thì index này dừng migration: xử lý tay trước, không tự huỷ lệnh.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_withdrawals_account_open"
        ON "withdrawals" ("account_id")
        WHERE "status" IN (1, 2)
    `);

    await queryRunner.query(`
      INSERT INTO "system_configurations" ("key", "value", "type", "group", "description")
      VALUES
        (
          'withdrawal.min_amount', '500000', 2, 'withdrawal',
          'Số tiền tối thiểu mỗi lệnh rút (VND), so trên amount trước phí.'
        ),
        (
          'withdrawal.max_amount', '100000000', 2, 'withdrawal',
          'Số tiền tối đa mỗi lệnh rút (VND), so trên amount trước phí.'
        ),
        (
          'withdrawal.processing_ttl_minutes', '4320', 2, 'withdrawal',
          'Hạn xử lý (phút) kể từ khi admin nhận lệnh. Quá hạn thì email cảnh báo mỗi giờ cho admin đang nhận và SuperAdmin.'
        )
    `);
  }

  // down phải đảo ngược đúng thứ tự của up: xoá index/constraint trước, bảng sau
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "system_configurations"
       WHERE "key" IN ('withdrawal.min_amount', 'withdrawal.max_amount', 'withdrawal.processing_ttl_minutes')
    `);
    await queryRunner.query(`DROP INDEX "UQ_withdrawals_account_open"`);
    await queryRunner.query(`
      ALTER TABLE "withdrawals"
        DROP CONSTRAINT "CHK_withdrawals_processing_needs_started_at",
        DROP COLUMN "processing_reminded_at",
        DROP COLUMN "processing_started_at"
    `);
  }
}
