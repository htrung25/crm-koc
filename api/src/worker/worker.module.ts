import { getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { EmailService } from '../infra/email/email.service';
import { StorageLedgerService } from '../infra/storage/storage-ledger.service';
import { StorageService } from '../infra/storage/storage.service';
import { StorageObject } from '../common/entities/storage-object.entity';
import { DatabaseModule } from '../infra/database/database.module';
import { RedisModule } from '../infra/redis/redis.module';
import { AuthEntity } from '../module/auth/entities/auth.entity';
import { KycDocument } from '../module/kyc/entities/kyc-document.entity';
import { KycSubmission } from '../module/kyc/entities/kyc-submission.entity';
import {
  BULL_HEALTH_QUEUES,
  BullHealthIndicator,
} from '../infra/health/bull.health';
import { RedisHealthIndicator } from '../infra/health/redis.health';
import { WorkerHealthController } from '../infra/health/worker-health.controller';
import { EmailProcessor } from '../infra/email/processors/email.processor';
import { KycExpiryService } from '../module/kyc/processors/kyc-expiry.service';
import { KycMaintenanceProcessor } from '../module/kyc/processors/kyc-maintenance.processor';
import { StorageGcService } from '../infra/storage/storage-gc.service';
import { StorageProcessor } from '../infra/storage/processors/storage.processor';
import { QueueModule } from '../infra/queue/queue.module';
import {
  QUEUE_ADMIN,
  QUEUE_CAMPAIGN,
  QUEUE_EMAIL,
  QUEUE_KYC,
  QUEUE_PAYMENT,
  QUEUE_STORAGE,
} from '../infra/queue/queue-names';
import { Escrow } from '../module/payment/entities/escrow.entity';
import { Wallet } from '../module/payment/entities/wallet.entity';
import { WalletTransaction } from '../module/payment/entities/wallet-transaction.entity';
import { EscrowService } from '../module/payment/escrow.service';
import { Collaboration } from '../module/collaboration/entities/collaboration.entity';
import { CampaignApplication } from '../module/collaboration/entities/campaign-application.entity';
import { WalletService } from '../module/payment/wallet.service';
import { Campaign } from '../module/brand/entities/campaign.entity';
import { CampaignStatusHistory } from '../module/brand/entities/campaign-status-history.entity';
import { CampaignReviewSubmission } from '../module/brand/entities/campaign-review-submission.entity';
import { CampaignTransitionService } from '../module/brand/campaign-transition.service';
import { EscrowExpiryProcessor } from '../module/payment/processors/escrow-expiry.processor';
import { OtpService } from '../security/otp.service';
import { KafkaModule } from '../infra/kafka/kafka.module';
import { Withdrawal } from '../module/payment/entities/withdrawal.entity';
import { WithdrawalOverdueProcessor } from '../module/payment/processors/withdrawal-overdue.processor';
import { AdminNotification } from '../module/admin/entities/admin-notification.entity';
import { AdminNotificationPurgeProcessor } from '../module/admin/processors/admin-notification-purge.processor';
import { SystemConfigurationModule } from '../module/system-configuration/system-configuration.module';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    RedisModule,
    QueueModule,
    TerminusModule,
    KafkaModule,
    SystemConfigurationModule,
    TypeOrmModule.forFeature([
      KycSubmission,
      KycDocument,
      StorageObject,
      AuthEntity,
      Escrow,
      Wallet,
      WalletTransaction,
      Collaboration,
      Campaign,
      CampaignStatusHistory,
      CampaignReviewSubmission,
      CampaignApplication,
      Withdrawal,
      AdminNotification,
    ]),
  ],
  controllers: [WorkerHealthController],
  providers: [
    RedisHealthIndicator,
    BullHealthIndicator,
    EmailProcessor,
    EmailService,
    OtpService,
    KycExpiryService,
    KycMaintenanceProcessor,
    StorageProcessor,
    StorageService,
    StorageLedgerService,
    StorageGcService,
    WalletService,
    EscrowService,
    CampaignTransitionService,
    EscrowExpiryProcessor,
    WithdrawalOverdueProcessor,
    AdminNotificationPurgeProcessor,
    {
      provide: BULL_HEALTH_QUEUES,
      inject: [
        getQueueToken(QUEUE_EMAIL),
        getQueueToken(QUEUE_STORAGE),
        getQueueToken(QUEUE_KYC),
        getQueueToken(QUEUE_CAMPAIGN),
        getQueueToken(QUEUE_PAYMENT),
        getQueueToken(QUEUE_ADMIN),
      ],
      useFactory: (...queues: Queue[]) => queues,
    },
  ],
})
export class WorkerModule {}
