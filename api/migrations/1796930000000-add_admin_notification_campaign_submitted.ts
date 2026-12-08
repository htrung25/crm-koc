import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAdminNotificationCampaignSubmitted1796930000000 implements MigrationInterface {
  name = 'AddAdminNotificationCampaignSubmitted1796930000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "admin_notifications"
        DROP CONSTRAINT "CHK_admin_notifications_type",
        DROP CONSTRAINT "CHK_admin_notifications_resource_type",
        ADD CONSTRAINT "CHK_admin_notifications_type" CHECK ("type" IN (1, 2, 3, 4)),
        ADD CONSTRAINT "CHK_admin_notifications_resource_type"
          CHECK ("resource_type" IN ('collaboration', 'withdrawal', 'campaign'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "admin_notifications" WHERE "type" = 4 OR "resource_type" = 'campaign'`,
    );
    await queryRunner.query(`
      ALTER TABLE "admin_notifications"
        DROP CONSTRAINT "CHK_admin_notifications_type",
        DROP CONSTRAINT "CHK_admin_notifications_resource_type",
        ADD CONSTRAINT "CHK_admin_notifications_type" CHECK ("type" IN (1, 2, 3)),
        ADD CONSTRAINT "CHK_admin_notifications_resource_type"
          CHECK ("resource_type" IN ('collaboration', 'withdrawal'))
    `);
  }
}
