import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../../common/enum/admin-notification.enum';
import { EWithdrawalStatus } from '../../../common/enum/payment.enum';
import { notifyAdmins } from '../../admin/util/admin-notification.util';
import { EmailQueueService } from '../../../infra/email/email-queue.service';
import { repeatableJobOptions } from '../../../infra/queue/job-options';
import {
  JOB_REMIND_OVERDUE_WITHDRAWALS,
  JOB_SEND_WITHDRAWAL_OVERDUE,
  QUEUE_PAYMENT,
  SCHEDULER_REMIND_OVERDUE_WITHDRAWALS,
} from '../../../infra/queue/queue-names';
import {
  OVERDUE_WITHDRAWAL_BATCH,
  WITHDRAWAL_PROCESSING_TTL_KEY,
} from '../constants/payment.constants';
import { Withdrawal } from '../entities/withdrawal.entity';
import type { OverdueWithdrawalRow } from '../types/payment.types';

/**
 * Lệnh PROCESSING quá hạn thì nhắc mỗi giờ tới khi rời PROCESSING. Job chạy 10
 * phút một lần để lần nhắc đầu không trễ cả tiếng; processing_reminded_at giữ nhịp 1 giờ.
 */
@Processor(QUEUE_PAYMENT)
export class WithdrawalOverdueProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(WithdrawalOverdueProcessor.name);

  constructor(
    @InjectRepository(Withdrawal)
    private readonly withdrawalRepository: Repository<Withdrawal>,
    private readonly emailQueue: EmailQueueService,
    @InjectQueue(QUEUE_PAYMENT) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SCHEDULER_REMIND_OVERDUE_WITHDRAWALS,
      { pattern: '*/10 * * * *' },
      { name: JOB_REMIND_OVERDUE_WITHDRAWALS, opts: repeatableJobOptions() },
    );
  }

  async process(job: Job): Promise<void> {
    if (job.name === JOB_REMIND_OVERDUE_WITHDRAWALS) {
      await this.remindOverdue();
      return;
    }
    this.logger.warn(`unrecognized payment job: ${job.name}`);
  }

  private async remindOverdue(): Promise<void> {
    const ttlMinutes = await this.ttlMinutes();
    if (ttlMinutes === null) return;

    for (const { id } of await this.markOverdue(ttlMinutes)) {
      try {
        await this.emailQueue.enqueueWithdrawalEmail(
          JOB_SEND_WITHDRAWAL_OVERDUE,
          id,
        );
      } catch (error) {
        this.logger.error(
          `enqueue overdue reminder failed for withdrawal ${id}`,
          error as Error,
        );
      }
    }
  }

  // Đánh dấu trước rồi mới đẩy mail: hai worker không cùng nhắc một lệnh.
  // Thông báo admin ghi cùng transaction với processing_reminded_at.
  @Transactional()
  private async markOverdue(
    ttlMinutes: number,
  ): Promise<OverdueWithdrawalRow[]> {
    const result = await this.withdrawalRepository
      .createQueryBuilder()
      .update(Withdrawal)
      .set({ processingRemindedAt: () => 'now()' })
      .where(
        `id IN (
          SELECT id FROM withdrawals
           WHERE status = :processing
             AND processing_started_at + make_interval(mins => CAST(:ttl AS int)) <= now()
             AND (processing_reminded_at IS NULL OR processing_reminded_at <= now() - interval '1 hour')
           ORDER BY processing_started_at
           LIMIT :batch
           FOR UPDATE SKIP LOCKED
        )`,
        {
          processing: EWithdrawalStatus.PROCESSING,
          ttl: ttlMinutes,
          batch: OVERDUE_WITHDRAWAL_BATCH,
        },
      )
      .returning(
        'id, transaction_code, amount, reviewed_by, processing_started_at',
      )
      .execute();
    const rows = result.raw as OverdueWithdrawalRow[];

    await notifyAdmins(
      this.withdrawalRepository,
      rows.map((row) => ({
        type: EAdminNotificationType.WITHDRAWAL_OVERDUE,
        resourceType: EAdminNotificationResource.WITHDRAWAL,
        resourceId: row.id,
        payload: {
          transactionCode: row.transaction_code,
          amount: row.amount,
          claimedBy: row.reviewed_by,
          processingStartedAt: row.processing_started_at,
        },
      })),
    );
    return rows;
  }

  // Đọc thẳng DB: worker không nạp SystemConfigurationService.
  private async ttlMinutes(): Promise<number | null> {
    const rows = await this.withdrawalRepository.query<{ value: string }[]>(
      `SELECT "value" FROM "system_configurations" WHERE "key" = $1`,
      [WITHDRAWAL_PROCESSING_TTL_KEY],
    );
    const minutes = Number(rows[0]?.value);
    if (!Number.isSafeInteger(minutes) || minutes <= 0) {
      this.logger.error(`${WITHDRAWAL_PROCESSING_TTL_KEY} is misconfigured`);
      return null;
    }
    return minutes;
  }
}
