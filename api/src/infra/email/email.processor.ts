import { randomUUID } from 'node:crypto';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DelayedError, type Job } from 'bullmq';
import { Raw, Repository } from 'typeorm';
import { EmailService } from './email.service';
import { EKycRejectReason } from '../../common/enum/kyc.enum';
import { AuthEntity } from '../../module/auth/entities/auth.entity';
import {
  KYC_STATUS_LABEL,
  KYC_TIER_LABEL,
} from '../../module/kyc/constants/kyc.constants';
import { KycSubmission } from '../../module/kyc/entities/kyc-submission.entity';
import { OtpService } from '../../security/otp.service';
import { SystemConfigurationService } from '../../module/system-configuration/system-configuration.service';
import {
  JOB_SEND_CAMPAIGN_DECISION,
  JOB_SEND_KYC_STATUS,
  JOB_SEND_OTP,
  JOB_SEND_WITHDRAWAL_OVERDUE,
  JOB_SEND_WITHDRAWAL_REJECTED,
  QUEUE_EMAIL,
} from '../queue/queue-names';
import type {
  CampaignDecisionEmailJob,
  SendKycStatusJob,
  SendOtpJob,
  WithdrawalEmailJob,
} from './types/email-job.types';
import { Withdrawal } from '../../module/payment/entities/withdrawal.entity';
import { EWithdrawalStatus } from '../../common/enum/payment.enum';
import { EAdminRole } from '../../module/admin/constants/admin-roles.enum';
import { BLOCKED_ACCOUNT_STATUSES } from '../../common/constants/account.constants';
import {
  ECampaignRejectReason,
  EReviewSubmissionStatus,
} from '../../common/enum/campaign.enum';
import { CampaignReviewSubmission } from '../../module/brand/entities/campaign-review-submission.entity';
import {
  CAMPAIGN_DECISION_EMAIL,
  CAMPAIGN_REJECT_REASON_LABEL,
  NON_RESUBMITTABLE_REJECT_REASONS,
} from '../../module/brand/constants/campaign.constants';

const EMAIL_PROCESSOR_CONCURRENCY = 5;
// Dài hơn timeout SendGrid 10s; mọi ghi hoàn tất/nhả lease đều ràng token.
const KYC_NOTIFICATION_LEASE_SECONDS = 60;
// Email hệ thống đang tắt: hoãn job, cứ chừng này lại kiểm lại công tắc.
const EMAIL_PAUSED_RECHECK_MS = 5 * 60_000;

@Processor(QUEUE_EMAIL, { concurrency: EMAIL_PROCESSOR_CONCURRENCY })
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);
  private readonly otpTtlSeconds: number;

  constructor(
    private readonly emailService: EmailService,
    configService: ConfigService,
    @InjectRepository(KycSubmission)
    private readonly submissionRepository: Repository<KycSubmission>,
    @InjectRepository(AuthEntity)
    private readonly accountRepository: Repository<AuthEntity>,
    private readonly otpService: OtpService,
    @InjectRepository(Withdrawal)
    private readonly withdrawalRepository: Repository<Withdrawal>,
    private readonly systemConfig: SystemConfigurationService,
    @InjectRepository(CampaignReviewSubmission)
    private readonly reviewRepository: Repository<CampaignReviewSubmission>,
  ) {
    super();
    this.otpTtlSeconds = Number(configService.get('OTP_TTL_SECONDS', 300));
  }

  async process(job: Job, token?: string): Promise<void> {
    // OTP luôn gửi. KYC bỏ qua trước khi claim: reconcile gửi bù vì notifiedAt
    // còn null. Mail khác không có reconcile nên hoãn job, không tốn attempt.
    if (job.name !== JOB_SEND_OTP && !(await this.systemEmailsActive())) {
      if (job.name === JOB_SEND_KYC_STATUS) return;
      await job.moveToDelayed(Date.now() + EMAIL_PAUSED_RECHECK_MS, token);
      throw new DelayedError();
    }

    switch (job.name) {
      case JOB_SEND_OTP:
        return this.sendOtp(job);
      case JOB_SEND_KYC_STATUS:
        return this.sendKycStatus(job);
      case JOB_SEND_WITHDRAWAL_REJECTED:
        return this.sendWithdrawalRejected(job);
      case JOB_SEND_WITHDRAWAL_OVERDUE:
        return this.sendWithdrawalOverdue(job);
      case JOB_SEND_CAMPAIGN_DECISION:
        return this.sendCampaignDecision(job);
      default:
        this.logger.warn(`unrecognized email job: ${job.name}`);
    }
  }

  // Đọc lỗi thì coi như bật: tắt email là thao tác chủ động, hiếm.
  private async systemEmailsActive(): Promise<boolean> {
    try {
      const toggles = await this.systemConfig.getEnvironmentToggles();
      return toggles.ENV_SYSTEM_EMAILS_ACTIVE !== false;
    } catch (error) {
      this.logger.error(
        `cannot read ENV_SYSTEM_EMAILS_ACTIVE: ${(error as Error).message}`,
      );
      return true;
    }
  }

  private async sendOtp(job: Job): Promise<void> {
    const data = job.data as SendOtpJob;

    // Guard rẻ, chặn trước khi chạm Redis/DB. TTL của key mới là chốt thật.
    const ageSeconds = (Date.now() - job.timestamp) / 1000;
    if (ageSeconds > this.otpTtlSeconds) {
      this.logger.warn(
        `dropping expired OTP job for account ${data.accountId}`,
      );
      return;
    }

    // Key hết hạn thì không còn gì đáng gửi: retry không gửi mã chết nữa.
    const otp = await this.otpService.peek(data.accountId);
    if (!otp) {
      this.logger.warn(
        `OTP for account ${data.accountId} has expired, skipping job`,
      );
      return;
    }

    const account = await this.accountRepository.findOne({
      where: { id: data.accountId },
      select: { email: true, name: true },
    });
    if (!account?.email) {
      this.logger.warn(
        `account ${data.accountId} has no email address to send OTP`,
      );
      return;
    }

    await this.emailService.sendOtpEmail(
      account.email,
      otp,
      account.name || 'Valued User',
    );
  }

  private async sendKycStatus(job: Job): Promise<void> {
    const { submissionId, status } = job.data as SendKycStatusJob;

    const claimToken = randomUUID();
    const claimed = await this.submissionRepository
      .createQueryBuilder()
      .update(KycSubmission)
      .set({
        notificationClaimToken: claimToken,
        notificationClaimUntil: () =>
          `CURRENT_TIMESTAMP + interval '${KYC_NOTIFICATION_LEASE_SECONDS} seconds'`,
      })
      .where(
        'id = :submissionId AND status = :status AND notified_at IS NULL',
        { submissionId, status },
      )
      .andWhere(
        '(notification_claim_until IS NULL OR notification_claim_until <= CURRENT_TIMESTAMP)',
      )
      .execute();
    if (!claimed.affected) return;

    try {
      // Status có thể đã đổi sau khi claim; không gửi nội dung của lần cũ.
      const submission = await this.submissionRepository.findOne({
        where: {
          id: submissionId,
          status,
          notificationClaimToken: claimToken,
          notificationClaimUntil: Raw(
            (column) => `${column} > CURRENT_TIMESTAMP`,
          ),
        },
        relations: { account: true },
      });
      if (!submission) return;
      const email = submission.account?.email;
      if (!email) {
        throw new Error(`KYC submission ${submissionId} has no email address`);
      }

      await this.emailService.sendKycStatusNotification({
        to: email,
        displayName: submission.account.name || 'Valued User',
        status: KYC_STATUS_LABEL[status],
        tier: KYC_TIER_LABEL[submission.tier],
        rejectReason: submission.rejectReason
          ? EKycRejectReason[submission.rejectReason]
          : null,
        reviewNote: submission.reviewNote,
      });
      const completed = await this.submissionRepository
        .createQueryBuilder()
        .update(KycSubmission)
        .set({
          notifiedAt: () => 'CURRENT_TIMESTAMP',
          notificationClaimToken: null,
          notificationClaimUntil: null,
        })
        .where(
          'id = :submissionId AND status = :status AND notification_claim_token = :claimToken',
          { submissionId, status, claimToken },
        )
        .execute();
      if (!completed.affected) {
        this.logger.warn(
          `KYC email accepted after claim was superseded: submission=${submissionId} claim=${claimToken}`,
        );
      }
    } finally {
      // Bao gồm DB read lỗi, SendGrid lỗi và completion lỗi.
      // Không nhả claim mới của worker khác. Nếu DB chết, lease tự hết hạn.
      await this.releaseClaim(submissionId, claimToken);
    }
  }

  private async sendWithdrawalRejected(job: Job): Promise<void> {
    const { withdrawalId } = job.data as WithdrawalEmailJob;
    const withdrawal = await this.withdrawalRepository.findOneBy({
      id: withdrawalId,
      status: EWithdrawalStatus.REJECTED,
    });
    if (!withdrawal?.rejectReason) return;

    const account = await this.accountRepository.findOne({
      where: { id: withdrawal.accountId },
      select: { email: true, name: true },
    });
    if (!account?.email) {
      this.logger.warn(`account of withdrawal ${withdrawalId} has no email`);
      return;
    }

    await this.emailService.sendWithdrawalRejected({
      to: account.email,
      displayName: account.name || 'Valued User',
      transactionCode: withdrawal.transactionCode,
      amount: withdrawal.amount,
      rejectReason: withdrawal.rejectReason,
    });
  }

  private async sendCampaignDecision(job: Job): Promise<void> {
    const { submissionId } = job.data as CampaignDecisionEmailJob;
    const submission = await this.reviewRepository.findOne({
      where: { id: submissionId, status: EReviewSubmissionStatus.DECIDED },
      relations: { campaign: true },
    });
    if (!submission?.decision || !submission.campaign) return;

    const account = await this.accountRepository.findOne({
      where: { id: submission.campaign.brandId },
      select: { email: true, name: true },
    });
    if (!account?.email) {
      this.logger.warn(`brand of review ${submissionId} has no email`);
      return;
    }

    const reasonCode = submission.reasonCode as ECampaignRejectReason | null;
    const title = submission.snapshot.campaign.title;
    const { outcome, nextStep } = CAMPAIGN_DECISION_EMAIL[submission.decision];
    await this.emailService.sendCampaignDecision({
      to: account.email,
      displayName: account.name || 'Valued User',
      campaignCode: submission.campaign.code,
      title: typeof title === 'string' ? title : '',
      outcome,
      nextStep:
        reasonCode && NON_RESUBMITTABLE_REJECT_REASONS.includes(reasonCode)
          ? 'This reason does not allow resubmission.'
          : nextStep,
      reason: reasonCode ? CAMPAIGN_REJECT_REASON_LABEL[reasonCode] : null,
      feedbackItems: submission.feedbackItems ?? [],
    });
  }

  // Lệnh đã rời PROCESSING lúc job chạy thì thôi, không cảnh báo nhầm.
  private async sendWithdrawalOverdue(job: Job): Promise<void> {
    const { withdrawalId } = job.data as WithdrawalEmailJob;
    const withdrawal = await this.withdrawalRepository.findOneBy({
      id: withdrawalId,
      status: EWithdrawalStatus.PROCESSING,
    });
    if (!withdrawal?.processingStartedAt) return;

    const rows = await this.accountRepository.query<
      { email: string; claimer: boolean; blocked: boolean }[]
    >(
      `
      SELECT a."email", a."id" = $1 AS claimer, a."status" = ANY($3::smallint[]) AS blocked
        FROM "accounts" a
        LEFT JOIN "admin_users" au ON au."account_id" = a."id"
       WHERE a."id" = $1 OR au."admin_role" = $2
      `,
      [withdrawal.reviewedBy, EAdminRole.SUPER_ADMIN, BLOCKED_ACCOUNT_STATUSES],
    );
    const to = rows.filter((r) => !r.blocked).map((r) => r.email);
    if (to.length === 0) {
      this.logger.error(
        `overdue withdrawal ${withdrawalId} has no active recipient`,
      );
      return;
    }

    await this.emailService.sendWithdrawalOverdue({
      to,
      transactionCode: withdrawal.transactionCode,
      amount: withdrawal.amount,
      claimedByEmail: rows.find((r) => r.claimer)?.email ?? null,
      processingStartedAt: withdrawal.processingStartedAt,
    });
  }

  private async releaseClaim(
    submissionId: string,
    claimToken: string,
  ): Promise<void> {
    await this.submissionRepository
      .createQueryBuilder()
      .update(KycSubmission)
      .set({ notificationClaimToken: null, notificationClaimUntil: null })
      .where('id = :submissionId AND notification_claim_token = :claimToken', {
        submissionId,
        claimToken,
      })
      .execute();
  }
}
