import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCollaborationDisputeDetails1794375105233 implements MigrationInterface {
  name = 'AddCollaborationDisputeDetails1794375105233';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // NOT VALID: dòng DISPUTED cũ chưa có lý do vẫn nằm yên, dòng mới bị ép.
    await queryRunner.query(`
      ALTER TABLE "collaborations"
        ADD COLUMN "dispute_reason"  varchar(1000),
        ADD COLUMN "disputed_by"     uuid,
        ADD COLUMN "disputed_at"     timestamptz,
        ADD COLUMN "resolution_note" varchar(1000),
        ADD COLUMN "resolved_at"     timestamptz,
        ADD CONSTRAINT "FK_collaborations_disputed_by"
          FOREIGN KEY ("disputed_by") REFERENCES "accounts" ("id"),
        ADD CONSTRAINT "CHK_collaborations_disputed_needs_reason"
          CHECK (
            "status" <> 6 OR (
              "dispute_reason" IS NOT NULL
              AND "disputed_by" IS NOT NULL
              AND "disputed_at" IS NOT NULL
            )
          ) NOT VALID,
        ADD CONSTRAINT "CHK_collaborations_resolution_pair"
          CHECK (("resolution_note" IS NULL) = ("resolved_at" IS NULL))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "collaborations"
        DROP CONSTRAINT IF EXISTS "CHK_collaborations_resolution_pair",
        DROP CONSTRAINT IF EXISTS "CHK_collaborations_disputed_needs_reason",
        DROP CONSTRAINT IF EXISTS "FK_collaborations_disputed_by",
        DROP COLUMN IF EXISTS "resolved_at",
        DROP COLUMN IF EXISTS "resolution_note",
        DROP COLUMN IF EXISTS "disputed_at",
        DROP COLUMN IF EXISTS "disputed_by",
        DROP COLUMN IF EXISTS "dispute_reason"
    `);
  }
}
