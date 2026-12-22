import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCampaignCancelReason1796940000000 implements MigrationInterface {
  name = 'AddCampaignCancelReason1796940000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "campaigns"
        ADD COLUMN "cancel_note" varchar(1000),
        ADD CONSTRAINT "CHK_campaigns_cancel_note"
          CHECK ("cancel_note" IS NULL OR "status" = 6),
        ADD CONSTRAINT "CHK_campaigns_cancel_reason_code"
          CHECK ("cancel_reason_code" IS NULL OR (
            "status" = 6 AND "cancel_reason_code" IN (
              'budget_changed', 'plan_changed', 'product_unavailable',
              'created_by_mistake', 'duplicate_campaign',
              'low_creator_interest', 'other'
            )
          ))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "campaigns"
        DROP CONSTRAINT "CHK_campaigns_cancel_reason_code",
        DROP COLUMN "cancel_note"
    `);
  }
}
