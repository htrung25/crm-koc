import { MigrationInterface, QueryRunner } from 'typeorm';

/** KYC theo account hai tầng (docs/kyc/T01): role → tier, thêm dữ liệu Mức 1. */
export class KycAccountTwoTier1795161609091 implements MigrationInterface {
  name = 'KycAccountTwoTier1795161609091';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // creator nộp CCCD → tầng 1; brand nộp giấy phép + thuế → tầng 2.
    await queryRunner.query(`
      ALTER TABLE "kyc_submissions" ADD COLUMN "tier" smallint
    `);
    await queryRunner.query(`
      UPDATE "kyc_submissions"
         SET "tier" = CASE "role" WHEN 'creator' THEN 1 ELSE 2 END
    `);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_kyc_submissions_open_per_role"`,
    );
    // Hồ sơ VERIFIED cũ chưa có dữ liệu Mức 1: hết hiệu lực, phải KYC lại. Prod
    // chưa có dữ liệu; đánh dấu đã báo để worker không gửi email hết hạn.
    await queryRunner.query(`
      UPDATE "kyc_submissions"
         SET "status" = 7, "notified_at" = now(),
             "notification_claim_token" = NULL, "notification_claim_until" = NULL
       WHERE "status" = 4
    `);
    await queryRunner.query(`
      ALTER TABLE "kyc_submissions"
        ALTER COLUMN "tier" SET NOT NULL,
        DROP CONSTRAINT IF EXISTS "CHK_kyc_submissions_role",
        DROP COLUMN "role",
        ADD CONSTRAINT "CHK_kyc_submissions_tier" CHECK ("tier" IN (1, 2)),
        ADD COLUMN "full_name"       varchar(255),
        ADD COLUMN "id_number_hash"  char(64),
        ADD COLUMN "id_number_last4" char(4),
        ADD COLUMN "date_of_birth"   date,
        ADD COLUMN "id_expires_at"   date,
        ADD COLUMN "legal_name"      varchar(255),
        ADD COLUMN "tax_code"        varchar(20),
        ADD CONSTRAINT "CHK_kyc_submissions_identity_fields_only_tier1"
          CHECK ("tier" = 1 OR ("full_name" IS NULL AND "id_number_hash" IS NULL
            AND "id_number_last4" IS NULL AND "date_of_birth" IS NULL AND "id_expires_at" IS NULL)),
        ADD CONSTRAINT "CHK_kyc_submissions_business_fields_only_tier2"
          CHECK ("tier" = 2 OR ("legal_name" IS NULL AND "tax_code" IS NULL)),
        ADD CONSTRAINT "CHK_kyc_submissions_verified_identity_data"
          CHECK ("status" <> 4 OR "tier" <> 1 OR ("full_name" IS NOT NULL
            AND "id_number_hash" IS NOT NULL AND "id_number_last4" IS NOT NULL
            AND "date_of_birth" IS NOT NULL AND "id_expires_at" IS NOT NULL)),
        ADD CONSTRAINT "CHK_kyc_submissions_verified_business_data"
          CHECK ("status" <> 4 OR "tier" <> 2 OR ("legal_name" IS NOT NULL
            AND "tax_code" IS NOT NULL))
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_kyc_submissions_open_per_tier"
        ON "kyc_submissions" ("account_id", "tier")
        WHERE "status" IN (1, 2, 3)
    `);
    // Một CCCD một account (đang VERIFIED). Mã số thuế cho dùng chung, admin quyết.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_kyc_submissions_verified_id_number"
        ON "kyc_submissions" ("id_number_hash")
        WHERE "status" = 4 AND "tier" = 1
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_kyc_submissions_tax_code"
        ON "kyc_submissions" ("tax_code")
        WHERE "tier" = 2 AND "tax_code" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kyc_submissions_tax_code"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_kyc_submissions_verified_id_number"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_kyc_submissions_open_per_tier"`,
    );
    await queryRunner.query(`
      ALTER TABLE "kyc_submissions"
        DROP CONSTRAINT IF EXISTS "CHK_kyc_submissions_verified_business_data",
        DROP CONSTRAINT IF EXISTS "CHK_kyc_submissions_verified_identity_data",
        DROP CONSTRAINT IF EXISTS "CHK_kyc_submissions_business_fields_only_tier2",
        DROP CONSTRAINT IF EXISTS "CHK_kyc_submissions_identity_fields_only_tier1",
        DROP COLUMN "tax_code",
        DROP COLUMN "legal_name",
        DROP COLUMN "id_expires_at",
        DROP COLUMN "date_of_birth",
        DROP COLUMN "id_number_last4",
        DROP COLUMN "id_number_hash",
        DROP COLUMN "full_name",
        DROP CONSTRAINT IF EXISTS "CHK_kyc_submissions_tier",
        ADD COLUMN "role" varchar(32)
    `);
    await queryRunner.query(`
      UPDATE "kyc_submissions"
         SET "role" = CASE "tier" WHEN 1 THEN 'creator' ELSE 'brand' END
    `);
    await queryRunner.query(`
      ALTER TABLE "kyc_submissions"
        ALTER COLUMN "role" SET NOT NULL,
        DROP COLUMN "tier",
        ADD CONSTRAINT "CHK_kyc_submissions_role"
          CHECK ("role" IN ('brand', 'creator'))
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_kyc_submissions_open_per_role"
        ON "kyc_submissions" ("account_id", "role")
        WHERE "status" IN (1, 2, 3)
    `);
  }
}
