import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCampaignSuspended1796950000000 implements MigrationInterface {
  name = 'AddCampaignSuspended1796950000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // SUSPENDED = 8: admin tạm dừng campaign đã duyệt để điều tra.
    await queryRunner.query(`
      ALTER TABLE "campaigns"
        ADD COLUMN "suspended_at" timestamptz,
        ADD COLUMN "suspend_reason_code" varchar(64),
        ADD COLUMN "suspend_note" varchar(1000),
        ADD COLUMN "suspension_reminded_at" timestamptz,
        DROP CONSTRAINT "CHK_campaigns_status",
        ADD CONSTRAINT "CHK_campaigns_status"
          CHECK ("status" IN (1, 2, 3, 4, 5, 6, 7, 8)),
        ADD CONSTRAINT "CHK_campaigns_suspended_at"
          CHECK (("status" = 8) = ("suspended_at" IS NOT NULL)),
        ADD CONSTRAINT "CHK_campaigns_suspend_reason_code"
          CHECK (
            ("status" = 8) = ("suspend_reason_code" IS NOT NULL)
            AND ("suspend_reason_code" IS NULL OR "suspend_reason_code" IN (
              'policy_violation', 'fraud_suspected'
            ))
          ),
        ADD CONSTRAINT "CHK_campaigns_suspension_extras"
          CHECK ("status" = 8 OR (
            "suspend_note" IS NULL AND "suspension_reminded_at" IS NULL
          ))
    `);
    await queryRunner.query(`
      ALTER TABLE "campaign_status_history"
        DROP CONSTRAINT "CHK_campaign_status_history_to_status",
        DROP CONSTRAINT "CHK_campaign_status_history_from_status",
        ADD CONSTRAINT "CHK_campaign_status_history_to_status"
          CHECK ("to_status" IN (1, 2, 3, 4, 5, 6, 7, 8)),
        ADD CONSTRAINT "CHK_campaign_status_history_from_status"
          CHECK ("from_status" IS NULL OR "from_status" IN (1, 2, 3, 4, 5, 6, 7, 8))
    `);
    await queryRunner.query(`
      ALTER TABLE "admin_notifications"
        DROP CONSTRAINT "CHK_admin_notifications_type",
        ADD CONSTRAINT "CHK_admin_notifications_type"
          CHECK ("type" IN (1, 2, 3, 4, 5))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "admin_notifications"
        DROP CONSTRAINT "CHK_admin_notifications_type",
        ADD CONSTRAINT "CHK_admin_notifications_type"
          CHECK ("type" IN (1, 2, 3, 4))
    `);
    await queryRunner.query(`
      ALTER TABLE "campaign_status_history"
        DROP CONSTRAINT "CHK_campaign_status_history_to_status",
        DROP CONSTRAINT "CHK_campaign_status_history_from_status",
        ADD CONSTRAINT "CHK_campaign_status_history_to_status"
          CHECK ("to_status" IN (1, 2, 3, 4, 5, 6, 7)),
        ADD CONSTRAINT "CHK_campaign_status_history_from_status"
          CHECK ("from_status" IS NULL OR "from_status" IN (1, 2, 3, 4, 5, 6, 7))
    `);
    await queryRunner.query(`
      ALTER TABLE "campaigns"
        DROP CONSTRAINT "CHK_campaigns_suspension_extras",
        DROP CONSTRAINT "CHK_campaigns_suspend_reason_code",
        DROP CONSTRAINT "CHK_campaigns_suspended_at",
        DROP CONSTRAINT "CHK_campaigns_status",
        ADD CONSTRAINT "CHK_campaigns_status"
          CHECK ("status" IN (1, 2, 3, 4, 5, 6, 7)),
        DROP COLUMN "suspension_reminded_at",
        DROP COLUMN "suspend_note",
        DROP COLUMN "suspend_reason_code",
        DROP COLUMN "suspended_at"
    `);
  }
}
