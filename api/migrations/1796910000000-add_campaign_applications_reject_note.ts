import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCampaignApplicationsRejectNote1796910000000 implements MigrationInterface {
  name = 'AddCampaignApplicationsRejectNote1796910000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Lời nhắn của brand khi từ chối, chỉ có ở hồ sơ bị từ chối.
    await queryRunner.query(`
      ALTER TABLE "campaign_applications"
        ADD COLUMN "reject_note" varchar(1000),
        ADD CONSTRAINT "CHK_campaign_applications_reject_note"
          CHECK ("reject_note" IS NULL OR "status" = 3)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "campaign_applications" DROP COLUMN "reject_note"
    `);
  }
}
