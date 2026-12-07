import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDecisionEmailNotifiedAt1796920000000 implements MigrationInterface {
  name = 'AddDecisionEmailNotifiedAt1796920000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Mốc đã gửi email quyết định; NULL thì reconcile gửi bù khi job bị mất.
    // Chỉ backfill dòng quá 1 ngày: dòng mới có thể còn job chờ (email tắt),
    // đánh dấu là processor bỏ qua và mất mail. Để NULL thì reconcile dùng
    // chung jobId với job đang chờ; cùng lắm gửi trùng mail của 1 ngày qua.
    await queryRunner.query(`
      ALTER TABLE "campaign_review_submissions" ADD COLUMN "notified_at" timestamptz
    `);
    await queryRunner.query(`
      UPDATE "campaign_review_submissions"
         SET "notified_at" = "decided_at"
       WHERE "status" = 'decided' AND "decided_at" < now() - interval '1 day'
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_campaign_review_submissions_unnotified"
        ON "campaign_review_submissions" ("decided_at")
        WHERE "status" = 'decided' AND "notified_at" IS NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "withdrawals" ADD COLUMN "reject_notified_at" timestamptz
    `);
    await queryRunner.query(`
      UPDATE "withdrawals"
         SET "reject_notified_at" = "reviewed_at"
       WHERE "status" = 4 AND "reviewed_at" < now() - interval '1 day'
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_withdrawals_reject_unnotified"
        ON "withdrawals" ("reviewed_at")
        WHERE "status" = 4 AND "reject_notified_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "withdrawals" DROP COLUMN "reject_notified_at"
    `);
    await queryRunner.query(`
      ALTER TABLE "campaign_review_submissions" DROP COLUMN "notified_at"
    `);
  }
}
