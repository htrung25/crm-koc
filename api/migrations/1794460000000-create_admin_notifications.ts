import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAdminNotifications1794460000000 implements MigrationInterface {
  name = 'CreateAdminNotifications1794460000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Mỗi admin một dòng cho mỗi đối tượng: sự kiện mới ghi đè dòng cũ.
    await queryRunner.query(`
      CREATE TABLE "admin_notifications" (
        "id"            uuid         NOT NULL DEFAULT uuidv7(),
        "recipient_id"  uuid         NOT NULL,
        "type"          smallint     NOT NULL,
        "resource_type" varchar(32)  NOT NULL,
        "resource_id"   uuid         NOT NULL,
        "payload"       jsonb        NOT NULL DEFAULT '{}'::jsonb,
        "read_at"       timestamptz,
        "created_at"    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "PK_admin_notifications" PRIMARY KEY ("id"),
        CONSTRAINT "FK_admin_notifications_recipient"
          FOREIGN KEY ("recipient_id") REFERENCES "accounts" ("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_admin_notifications_recipient_resource"
          UNIQUE ("recipient_id", "resource_type", "resource_id"),
        CONSTRAINT "CHK_admin_notifications_type" CHECK ("type" IN (1, 2, 3)),
        CONSTRAINT "CHK_admin_notifications_resource_type"
          CHECK ("resource_type" IN ('collaboration', 'withdrawal'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_admin_notifications_recipient_created"
        ON "admin_notifications" ("recipient_id", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_admin_notifications_unread"
        ON "admin_notifications" ("recipient_id") WHERE "read_at" IS NULL
    `);
    // Cho job xoá thông báo hết hạn.
    await queryRunner.query(`
      CREATE INDEX "IDX_admin_notifications_created"
        ON "admin_notifications" ("created_at")
    `);

    await queryRunner.query(`
      INSERT INTO "system_configurations" ("key", "value", "type", "group", "description")
      VALUES (
        'admin_notification.ttl_minutes', '4320', 2, 'admin_notification',
        'Thời hạn (phút) của thông báo admin, tính từ lần phát gần nhất. Hết hạn thì worker xoá.'
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "system_configurations" WHERE "key" = 'admin_notification.ttl_minutes'`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_notifications"`);
  }
}
