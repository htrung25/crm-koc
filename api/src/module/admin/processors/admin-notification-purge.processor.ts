import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { repeatableJobOptions } from '../../../infra/queue/job-options';
import {
  JOB_PURGE_ADMIN_NOTIFICATIONS,
  QUEUE_ADMIN,
  SCHEDULER_PURGE_ADMIN_NOTIFICATIONS,
} from '../../../infra/queue/queue-names';
import {
  ADMIN_NOTIFICATION_PURGE_BATCH,
  ADMIN_NOTIFICATION_TTL_KEY,
} from '../constants/admin-notification.constants';
import { AdminNotification } from '../entities/admin-notification.entity';

/** Xoá thông báo admin quá hạn, theo lô để không khoá bảng lâu. */
@Processor(QUEUE_ADMIN)
export class AdminNotificationPurgeProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(AdminNotificationPurgeProcessor.name);

  constructor(
    @InjectRepository(AdminNotification)
    private readonly notificationRepository: Repository<AdminNotification>,
    @InjectQueue(QUEUE_ADMIN) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SCHEDULER_PURGE_ADMIN_NOTIFICATIONS,
      { pattern: '0 * * * *' },
      { name: JOB_PURGE_ADMIN_NOTIFICATIONS, opts: repeatableJobOptions() },
    );
  }

  async process(job: Job): Promise<void> {
    if (job.name === JOB_PURGE_ADMIN_NOTIFICATIONS) {
      await this.purgeExpired();
      return;
    }
    this.logger.warn(`unrecognized admin job: ${job.name}`);
  }

  private async purgeExpired(): Promise<void> {
    const ttl = await this.ttlMinutes();
    if (ttl === null) return;

    let total = 0;
    for (;;) {
      const [, deleted] = await this.notificationRepository.query<
        [unknown, number]
      >(
        `
        DELETE FROM "admin_notifications"
         WHERE "id" IN (
           SELECT "id" FROM "admin_notifications"
            WHERE "created_at" <= now() - make_interval(mins => CAST($1 AS int))
            LIMIT $2
         )
        `,
        [ttl, ADMIN_NOTIFICATION_PURGE_BATCH],
      );
      total += deleted;
      if (deleted < ADMIN_NOTIFICATION_PURGE_BATCH) break;
    }
    if (total) this.logger.log(`purged ${total} expired admin notifications`);
  }

  // Config hỏng thì bỏ lượt, không xoá theo thời hạn đoán.
  private async ttlMinutes(): Promise<number | null> {
    const rows = await this.notificationRepository.query<{ value: string }[]>(
      `SELECT "value" FROM "system_configurations" WHERE "key" = $1`,
      [ADMIN_NOTIFICATION_TTL_KEY],
    );
    const minutes = Number(rows[0]?.value);
    if (!Number.isSafeInteger(minutes) || minutes <= 0) {
      this.logger.error(`${ADMIN_NOTIFICATION_TTL_KEY} is misconfigured`);
      return null;
    }
    return minutes;
  }
}
