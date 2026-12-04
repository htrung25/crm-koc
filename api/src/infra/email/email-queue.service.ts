import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { emailJobOptions } from '../queue/job-options';
import {
  JOB_SEND_CAMPAIGN_DECISION,
  JOB_SEND_KYC_STATUS,
  JOB_SEND_OTP,
  JOB_SEND_WITHDRAWAL_OVERDUE,
  JOB_SEND_WITHDRAWAL_REJECTED,
  QUEUE_EMAIL,
} from '../queue/queue-names';
import type { EKycStatus } from '../../common/enum/kyc.enum';
import type {
  CampaignDecisionEmailJob,
  SendKycStatusJob,
  SendOtpJob,
  WithdrawalEmailJob,
} from './types/email-job.types';

@Injectable()
export class EmailQueueService {
  constructor(@InjectQueue(QUEUE_EMAIL) private readonly queue: Queue) {}

  async enqueueOtp(payload: SendOtpJob): Promise<void> {
    await this.queue.add(JOB_SEND_OTP, payload, emailJobOptions(JOB_SEND_OTP));
  }

  async enqueueKycStatus(
    submissionId: string,
    status: EKycStatus,
  ): Promise<void> {
    const payload: SendKycStatusJob = { submissionId, status };
    await this.queue.add(
      JOB_SEND_KYC_STATUS,
      payload,
      emailJobOptions(JOB_SEND_KYC_STATUS),
    );
  }

  async enqueueWithdrawalEmail(
    job:
      typeof JOB_SEND_WITHDRAWAL_REJECTED | typeof JOB_SEND_WITHDRAWAL_OVERDUE,
    withdrawalId: string,
  ): Promise<void> {
    const payload: WithdrawalEmailJob = { withdrawalId };
    // jobId cố định: email tắt thì job bị hoãn, nhắc quá hạn mỗi giờ không
    // dồn thêm bản trùng cho cùng lệnh.
    await this.queue.add(job, payload, {
      ...emailJobOptions(job),
      jobId: `${job}-${withdrawalId}`,
    });
  }

  // Mỗi hồ sơ duyệt chỉ có một quyết định: jobId theo submission chống gửi trùng.
  async enqueueCampaignDecision(submissionId: string): Promise<void> {
    const payload: CampaignDecisionEmailJob = { submissionId };
    await this.queue.add(JOB_SEND_CAMPAIGN_DECISION, payload, {
      ...emailJobOptions(JOB_SEND_CAMPAIGN_DECISION),
      jobId: `${JOB_SEND_CAMPAIGN_DECISION}-${submissionId}`,
    });
  }
}
