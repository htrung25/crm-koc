import { MigrationInterface, QueryRunner } from 'typeorm';

const LOGIN = `'fail_credentials', 'fail_ip', 'fail_otp', 'fail_locked', 'fail_device', 'otp_sent', 'logout'`;
const WITHDRAWAL = `'withdrawal_processing', 'withdrawal_release', 'withdrawal_complete', 'withdrawal_reject', 'withdrawal_fail'`;
const ALL_WITHOUT = `${LOGIN}, 'create', 'update', 'delete', 'approve', 'reject'`;
const ALL_WITH = `${ALL_WITHOUT}, ${WITHDRAWAL}`;

export class AddAuditLogsWithdrawalActions1794228514042 implements MigrationInterface {
  name = 'AddAuditLogsWithdrawalActions1794228514042';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "CHK_audit_logs_action"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "CHK_audit_logs_action"
         CHECK ("action" IN (${ALL_WITH}))`,
    );

    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "CHK_audit_logs_action_matches_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "CHK_audit_logs_action_matches_category"
         CHECK (
           ("category" = 'login'    AND "action" IN (${LOGIN}))
           OR ("category" = 'audit'    AND "action" IN ('create', 'update', 'delete'))
           OR ("category" = 'approval' AND "action" IN ('approve', 'reject', ${WITHDRAWAL}))
         )`,
    );
  }

  // down phải đảo ngược đúng thứ tự của up: xoá index/constraint trước, bảng sau
  public async down(queryRunner: QueryRunner): Promise<void> {
    // Dòng withdrawal_* đã ghi sẽ chặn ADD CONSTRAINT. Cố ý: rollback dừng lại
    // cho người nhìn thay vì tự xoá bản ghi audit.
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "CHK_audit_logs_action_matches_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "CHK_audit_logs_action_matches_category"
         CHECK (
           ("category" = 'login'    AND "action" IN (${LOGIN}))
           OR ("category" = 'audit'    AND "action" IN ('create', 'update', 'delete'))
           OR ("category" = 'approval' AND "action" IN ('approve', 'reject'))
         )`,
    );

    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "CHK_audit_logs_action"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "CHK_audit_logs_action"
         CHECK ("action" IN (${ALL_WITHOUT}))`,
    );
  }
}
