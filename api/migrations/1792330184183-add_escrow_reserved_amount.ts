import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEscrowReservedAmount1792330184183 implements MigrationInterface {
  name = 'AddEscrowReservedAmount1792330184183';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Phần ký quỹ đã giữ chỗ cho hợp tác chưa chi; held - reserved là suất trống.
    // closed_at: campaign đã huỷ/hết hạn, phần trống đã hoàn về ví brand.
    await queryRunner.query(`
      ALTER TABLE "campaign_escrows"
        ADD COLUMN "reserved_amount" numeric(15,2) NOT NULL DEFAULT 0,
        ADD COLUMN "closed_at" timestamptz
    `);

    await queryRunner.query(`
      UPDATE "campaign_escrows" e
         SET "reserved_amount" = r.total
        FROM (
          SELECT c."campaign_id", sum(c."agreed_price")::numeric AS total
            FROM "collaborations" c
           WHERE c."status" IN (1, 2, 3, 6)
             AND NOT EXISTS (
               SELECT 1 FROM "wallet_transactions" t
                WHERE t."collaboration_id" = c."id"
             )
           GROUP BY c."campaign_id"
        ) r
       WHERE r."campaign_id" = e."campaign_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "campaign_escrows"
        ADD CONSTRAINT "CHK_campaign_escrows_reserved"
          CHECK ("reserved_amount" >= 0 AND "reserved_amount" <= "held_amount")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "campaign_escrows"
        DROP CONSTRAINT "CHK_campaign_escrows_reserved",
        DROP COLUMN "closed_at",
        DROP COLUMN "reserved_amount"
    `);
  }
}
