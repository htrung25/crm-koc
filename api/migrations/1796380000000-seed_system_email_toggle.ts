import { MigrationInterface, QueryRunner } from 'typeorm';

export class SeedSystemEmailToggle1796380000000 implements MigrationInterface {
  name = 'SeedSystemEmailToggle1796380000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Thiếu dòng này thì updateMany trả 404, admin không tắt được email.
    await queryRunner.query(`
      INSERT INTO "system_configurations" ("key", "value", "type", "group", "description")
      VALUES (
        'ENV_SYSTEM_EMAILS_ACTIVE', 'true', 3, 'environment',
        'false = tạm dừng email hệ thống (trừ OTP); bật lại thì gửi bù'
      )
      ON CONFLICT ("key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "system_configurations" WHERE "key" = 'ENV_SYSTEM_EMAILS_ACTIVE'
    `);
  }
}
