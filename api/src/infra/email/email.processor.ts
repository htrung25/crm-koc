import { randomUUID } from 'node:crypto';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DelayedError, type Job, Queue } from 'bullmq';
import { IsNull, MoreThan, Raw, Repository } from 'typeorm';
import { EmailService } from './email.service';
import { EmailQueueService } from './email-queue.service';
import { repeatableJobOptions } from '../queue/job-options';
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
  JOB_RECONCILE_DECISION_EMAILS,
  JOB_SEND_CAMPAIGN_DECISION,
  JOB_SEND_CAMPAIGN_SUSPENSION,
  JOB_SEND_KYC_STATUS,
  JOB_SEND_OTP,
  JOB_SEND_WITHDRAWAL_OVERDUE,
  JOB_SEND_WITHDRAWAL_REJECTED,
  QUEUE_EMAIL,
  SCHEDULER_RECONCILE_DECISION_EMAILS,
} from '../queue/queue-names';
import type {
  CampaignDecisionEmailJob,
  CampaignSuspensionEmailJob,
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
  ECampaignStatus,
  EReviewSubmissionStatus,
} from '../../common/enum/campaign.enum';
import { Campaign } from '../../module/brand/entities/campaign.entity';
import { CampaignStatusHistory } from '../../module/brand/entities/campaign-status-history.entity';
import { CampaignReviewSubmission } from '../../module/brand/entities/campaign-review-submission.entity';
import {
  CAMPAIGN_DECISION_EMAIL,
  CAMPAIGN_REJECT_REASON_LABEL,
  CAMPAIGN_SUSPEND_REASON_LABEL,
  NON_RESUBMITTABLE_REJECT_REASONS,
} from '../../module/brand/constants/campaign.constants';

const EMAIL_PROCESSOR_CONCURRENCY = 5;
// Dài hơn timeout SendGrid 10s; mọi ghi hoàn tất/nhả lease đều ràng token.
const KYC_NOTIFICATION_LEASE_SECONDS = 60;
// Email hệ thống đang tắt: hoãn job, cứ chừng này lại kiểm lại công tắc.
const EMAIL_PAUSED_RECHECK_MS = 5 * 60_000;
// Bỏ qua quyết định còn mới: job gốc có thể đang chạy hoặc chờ retry.
const DECISION_EMAIL_GRACE_MINUTES = 5;
const DECISION_EMAIL_RECONCILE_BATCH = 200;

@Processor(QUEUE_EMAIL, { concurrency: EMAIL_PROCESSOR_CONCURRENCY })
export class EmailProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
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
    private readonly emailQueue: EmailQueueService,
    @InjectQueue(QUEUE_EMAIL) private readonly queue: Queue,
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(CampaignStatusHistory)
    private readonly historyRepository: Repository<CampaignStatusHistory>,
  ) {
    super();
    this.otpTtlSeconds = Number(configService.get('OTP_TTL_SECONDS', 300));
  }

  /** upsert nên worker restart bao nhiêu lần cũng không nhân bản lịch. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SCHEDULER_RECONCILE_DECISION_EMAILS,
      { pattern: '*/10 * * * *' },
      { name: JOB_RECONCILE_DECISION_EMAILS, opts: repeatableJobOptions() },
    );
  }

  async process(job: Job, token?: string): Promise<void> {
    // OTP luôn gửi. KYC bỏ qua trước khi claim: reconcile gửi bù vì notifiedAt
    // còn null. Mail khác hoãn job, không tốn attempt; reconcile cũng nghỉ.
    if (job.name !== JOB_SEND_OTP && !(await this.systemEmailsActive())) {
      if (
        job.name === JOB_SEND_KYC_STATUS ||
        job.name === JOB_RECONCILE_DECISION_EMAILS
      ) {
        return;
      }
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
      case JOB_SEND_CAMPAIGN_SUSPENSION:
        return this.sendCampaignSuspension(job);
      case JOB_RECONCILE_DECISION_EMAILS:
        return this.reconcileDecisionEmails();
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
      rejectNotifiedAt: IsNull(),
    });
    if (!withdrawal) return;

    const account = await this.accountRepository.findOne({
      where: { id: withdrawal.accountId },
      select: { email: true, name: true },
    });
    // Không có gì để gửi vẫn đánh dấu, kẻo reconcile enqueue lại mãi.
    if (!account?.email || !withdrawal.rejectReason) {
      this.logger.warn(`withdrawal ${withdrawalId} has no rejection to email`);
    } else {
      await this.emailService.sendWithdrawalRejected({
        to: account.email,
        displayName: account.name || 'Valued User',
        transactionCode: withdrawal.transactionCode,
        amount: withdrawal.amount,
        rejectReason: withdrawal.rejectReason,
      });
    }
    await this.withdrawalRepository.update(
      { id: withdrawalId, rejectNotifiedAt: IsNull() },
      { rejectNotifiedAt: () => 'now()' },
    );
  }

  private async sendCampaignDecision(job: Job): Promise<void> {
    const { submissionId } = job.data as CampaignDecisionEmailJob;
    const submission = await this.reviewRepository.findOne({
      where: {
        id: submissionId,
        status: EReviewSubmissionStatus.DECIDED,
        notifiedAt: IsNull(),
      },
      relations: { campaign: true },
    });
    if (!submission) return;
    if (!submission.decision || !submission.campaign) {
      this.logger.warn(`review ${submissionId} has no decision to email`);
      return this.markDecisionNotified(submissionId);
    }

    const account = await this.accountRepository.findOne({
      where: { id: submission.campaign.brandId },
      select: { email: true, name: true },
    });
    if (!account?.email) {
      this.logger.warn(`brand of review ${submissionId} has no email`);
      // Không có gì để gửi vẫn đánh dấu, kẻo reconcile enqueue lại mãi.
      return this.markDecisionNotified(submissionId);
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
    await this.markDecisionNotified(submissionId);
  }

  private async sendCampaignSuspension(job: Job): Promise<void> {
    const { campaignId, accountId, version, status } =
      job.data as CampaignSuspensionEmailJob;
    // Job bị hoãn lâu mà campaign đã tạm dừng lại lần nữa: chỉ báo lần mới nhất.
    const superseded = await this.historyRepository.existsBy({
      campaignId,
      toStatus: ECampaignStatus.SUSPENDED,
      afterVersion: MoreThan(version),
    });
    if (superseded) return;
    const campaign = await this.campaignRepository.findOne({
      where: { id: campaignId, status },
      select: {
        id: true,
        brandId: true,
        code: true,
        title: true,
        suspendReasonCode: true,
        suspendNote: true,
      },
    });
    if (!campaign) return;
    const account = await this.accountRepository.findOne({
      where: { id: accountId },
      select: { email: true, name: true },
    });
    if (!account?.email) {
      this.logger.warn(`account ${accountId} has no email for suspension`);
      return;
    }

    const suspended = status === ECampaignStatus.SUSPENDED;
    const isBrand = accountId === campaign.brandId;
    const details = suspended
      ? [
          'All work on this campaign is on hold while our team reviews it. Content cannot be submitted or approved until it is resumed.',
          'The escrowed budget stays held during the review. If the campaign resumes, open deadlines are extended by the time it was suspended.',
        ]
      : [
          'Work can continue. Deadlines that were still open have been extended by the time the campaign was suspended.',
        ];
    // Lý do chỉ gửi brand: đang điều tra, chưa kết luận để báo creator.
    if (suspended && isBrand) {
      if (campaign.suspendReasonCode) {
        details.push(
          `Reason: ${CAMPAIGN_SUSPEND_REASON_LABEL[campaign.suspendReasonCode]}`,
        );
      }
      if (campaign.suspendNote) details.push(`Note: ${campaign.suspendNote}`);
    }

    await this.emailService.sendCampaignSuspension({
      to: account.email,
      displayName: account.name || 'Valued User',
      campaignCode: campaign.code,
      title: campaign.title ?? '',
      outcome: suspended ? 'has been suspended' : 'has been resumed',
      details,
    });
  }

  private async markDecisionNotified(submissionId: string): Promise<void> {
    await this.reviewRepository.update(
      { id: submissionId, notifiedAt: IsNull() },
      { notifiedAt: () => 'now()' },
    );
  }

  // Lưới an toàn khi enqueue sau commit bị mất (Redis chớp, worker chết).
  private async reconcileDecisionEmails(): Promise<void> {
    const decisions = await this.reviewRepository.query<{ id: string }[]>(
      `
      SELECT "id" FROM "campaign_review_submissions"
       WHERE "status" = $1 AND "notified_at" IS NULL
         AND "decided_at" < now() - make_interval(mins => $2::int)
       ORDER BY "decided_at" LIMIT $3
      `,
      [
        EReviewSubmissionStatus.DECIDED,
        DECISION_EMAIL_GRACE_MINUTES,
        DECISION_EMAIL_RECONCILE_BATCH,
      ],
    );
    for (const { id } of decisions) {
      await this.emailQueue.enqueueCampaignDecision(id);
    }

    const rejections = await this.withdrawalRepository.query<{ id: string }[]>(
      `
      SELECT "id" FROM "withdrawals"
       WHERE "status" = $1 AND "reject_notified_at" IS NULL
         AND "reviewed_at" < now() - make_interval(mins => $2::int)
       ORDER BY "reviewed_at" LIMIT $3
      `,
      [
        EWithdrawalStatus.REJECTED,
        DECISION_EMAIL_GRACE_MINUTES,
        DECISION_EMAIL_RECONCILE_BATCH,
      ],
    );
    for (const { id } of rejections) {
      await this.emailQueue.enqueueWithdrawalEmail(
        JOB_SEND_WITHDRAWAL_REJECTED,
        id,
      );
    }

    if (decisions.length || rejections.length) {
      this.logger.log(
        `reconcile: re-enqueued ${decisions.length} campaign decision, ` +
          `${rejections.length} withdrawal rejection emails`,
      );
    }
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
