import { MigrationInterface, QueryRunner } from 'typeorm';

const LOGIN = `'fail_credentials', 'fail_ip', 'fail_otp', 'fail_locked', 'fail_device', 'otp_sent', 'logout'`;
const WITHDRAWAL = `'withdrawal_processing', 'withdrawal_release', 'withdrawal_complete', 'withdrawal_reject', 'withdrawal_fail'`;
const APPROVAL_WITHOUT = `'approve', 'reject', ${WITHDRAWAL}`;
const APPROVAL_WITH = `${APPROVAL_WITHOUT}, 'request_changes'`;

const actionCheck = (approval: string) =>
  `CHECK ("action" IN (${LOGIN}, 'create', 'update', 'delete', ${approval}))`;
const categoryCheck = (approval: string) => `CHECK (
  ("category" = 'login'    AND "action" IN (${LOGIN}))
  OR ("category" = 'audit'    AND "action" IN ('create', 'update', 'delete'))
  OR ("category" = 'approval' AND "action" IN (${approval}))
)`;

export class AddAuditLogsRequestChangesAction1796900000000 implements MigrationInterface {
  name = 'AddAuditLogsRequestChangesAction1796900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.replace(queryRunner, APPROVAL_WITH);
  }

  // Dòng request_changes đã ghi sẽ chặn rollback. Cố ý: không tự xoá bản ghi audit.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.replace(queryRunner, APPROVAL_WITHOUT);
  }

  private async replace(queryRunner: QueryRunner, approval: string) {
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "CHK_audit_logs_action"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "CHK_audit_logs_action" ${actionCheck(approval)}`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" DROP CONSTRAINT "CHK_audit_logs_action_matches_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_logs" ADD CONSTRAINT "CHK_audit_logs_action_matches_category" ${categoryCheck(approval)}`,
    );
  }
}
