import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCampaignApplications1793830855560 implements MigrationInterface {
  name = 'CreateCampaignApplications1793830855560';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "campaign_applications" (
        "id"               uuid        NOT NULL DEFAULT uuidv7(),
        "campaign_id"      uuid        NOT NULL,
        "creator_id"       uuid        NOT NULL,
        "status"           smallint    NOT NULL DEFAULT 1,
        "message"          varchar(2000),
        "reject_reason"    smallint,
        "collaboration_id" uuid,
        "decided_at"       timestamptz,
        "created_at"       timestamptz NOT NULL DEFAULT now(),
        "updated_at"       timestamptz NOT NULL DEFAULT now(),

        CONSTRAINT "PK_campaign_applications_id" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_campaign_applications_status"
          CHECK ("status" BETWEEN 1 AND 4),
        -- Bị từ chối thì phải có lý do, và chỉ khi bị từ chối.
        CONSTRAINT "CHK_campaign_applications_reject_reason"
          CHECK (("status" = 3) = ("reject_reason" IS NOT NULL)
                 AND ("reject_reason" IS NULL OR "reject_reason" BETWEEN 1 AND 3)),
        -- Duyệt là tạo collab trong cùng transaction.
        CONSTRAINT "CHK_campaign_applications_collaboration"
          CHECK (("status" = 2) = ("collaboration_id" IS NOT NULL)),
        CONSTRAINT "CHK_campaign_applications_decided_at"
          CHECK (("status" = 1) = ("decided_at" IS NULL)),
        CONSTRAINT "FK_campaign_applications_campaign_id"
          FOREIGN KEY ("campaign_id") REFERENCES "campaigns" ("id")
          ON DELETE RESTRICT ON UPDATE CASCADE,
        CONSTRAINT "FK_campaign_applications_creator_id"
          FOREIGN KEY ("creator_id") REFERENCES "creator_profiles" ("account_id")
          ON DELETE RESTRICT ON UPDATE CASCADE,
        CONSTRAINT "FK_campaign_applications_collaboration_id"
          FOREIGN KEY ("collaboration_id") REFERENCES "collaborations" ("id")
          ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);

    // Mỗi creator chỉ một hồ sơ đang chờ mỗi campaign; bị từ chối/rút thì nộp lại được.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_campaign_applications_pending"
        ON "campaign_applications" ("campaign_id", "creator_id")
        WHERE "status" = 1
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_campaign_applications_campaign_status"
        ON "campaign_applications" ("campaign_id", "status", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_campaign_applications_creator"
        ON "campaign_applications" ("creator_id", "created_at" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_campaign_applications_creator"`);
    await queryRunner.query(
      `DROP INDEX "IDX_campaign_applications_campaign_status"`,
    );
    await queryRunner.query(`DROP INDEX "UQ_campaign_applications_pending"`);
    await queryRunner.query(`DROP TABLE "campaign_applications"`);
  }
}
