import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCampaignCompleted1793621600447 implements MigrationInterface {
  name = 'AddCampaignCompleted1793621600447';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // COMPLETED = 7: đã đóng tuyển và mọi hợp tác đã kết thúc.
    await queryRunner.query(`
      ALTER TABLE "campaigns"
        ADD COLUMN "completed_at" timestamptz,
        DROP CONSTRAINT "CHK_campaigns_status",
        ADD CONSTRAINT "CHK_campaigns_status"
          CHECK ("status" IN (1, 2, 3, 4, 5, 6, 7)),
        ADD CONSTRAINT "CHK_campaigns_completed_at"
          CHECK (("status" = 7) = ("completed_at" IS NOT NULL))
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "campaign_status_history"
        DROP CONSTRAINT "CHK_campaign_status_history_to_status",
        DROP CONSTRAINT "CHK_campaign_status_history_from_status",
        ADD CONSTRAINT "CHK_campaign_status_history_to_status"
          CHECK ("to_status" IN (1, 2, 3, 4, 5, 6)),
        ADD CONSTRAINT "CHK_campaign_status_history_from_status"
          CHECK ("from_status" IS NULL OR "from_status" IN (1, 2, 3, 4, 5, 6))
    `);
    await queryRunner.query(`
      ALTER TABLE "campaigns"
        DROP CONSTRAINT "CHK_campaigns_completed_at",
        DROP CONSTRAINT "CHK_campaigns_status",
        ADD CONSTRAINT "CHK_campaigns_status"
          CHECK ("status" IN (1, 2, 3, 4, 5, 6)),
        DROP COLUMN "completed_at"
    `);
  }
}
