import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Job } from 'bullmq';
import { Queue } from 'bullmq';
import { repeatableJobOptions } from '../../../infra/queue/job-options';
import {
  JOB_CLOSE_EXPIRED_ESCROWS,
  QUEUE_CAMPAIGN,
  SCHEDULER_CLOSE_EXPIRED_ESCROWS,
} from '../../../infra/queue/queue-names';
import { CampaignTransitionService } from '../../brand/campaign-transition.service';
import { EscrowService } from '../escrow.service';

@Processor(QUEUE_CAMPAIGN)
export class EscrowExpiryProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(EscrowExpiryProcessor.name);

  constructor(
    private readonly escrowService: EscrowService,
    private readonly transitionService: CampaignTransitionService,
    @InjectQueue(QUEUE_CAMPAIGN) private readonly queue: Queue,
  ) {
    super();
  }

  /** upsert nên worker restart bao nhiêu lần cũng không nhân bản lịch. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SCHEDULER_CLOSE_EXPIRED_ESCROWS,
      { pattern: '*/15 * * * *' },
      { name: JOB_CLOSE_EXPIRED_ESCROWS, opts: repeatableJobOptions() },
    );
  }

  async process(job: Job): Promise<void> {
    if (job.name === JOB_CLOSE_EXPIRED_ESCROWS) {
      await this.escrowService.cancelExpiredInvitations();
      await this.transitionService.rejectExpiredApplications();
      await this.escrowService.closeExpired();
      await this.transitionService.completeFinished();
      await this.transitionService.remindOverdueSuspensions();
      return;
    }
    this.logger.warn(`job campaign không nhận diện được: ${job.name}`);
  }
}
