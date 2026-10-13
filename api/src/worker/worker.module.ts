import { getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { EmailService } from '../infra/mail/email.service';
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
import { EmailProcessor } from '../module/notification/processors/email.processor';
import { KycExpiryService } from '../module/kyc/processors/kyc-expiry.service';
import { KycMaintenanceProcessor } from '../module/kyc/processors/kyc-maintenance.processor';
import { StorageGcService } from '../module/storage/processors/storage-gc.service';
import { StorageProcessor } from '../module/storage/processors/storage.processor';
import { QueueModule } from '../infra/queue/queue.module';
import {
  QUEUE_EMAIL,
  QUEUE_KYC,
  QUEUE_STORAGE,
} from '../infra/queue/queue-names';
import { OtpService } from '../security/otp.service';
import { KafkaModule } from '../infra/kafka/kafka.module';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    RedisModule,
    QueueModule,
    TerminusModule,
    KafkaModule,
    TypeOrmModule.forFeature([
      KycSubmission,
      KycDocument,
      StorageObject,
      AuthEntity,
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
    {
      provide: BULL_HEALTH_QUEUES,
      inject: [
        getQueueToken(QUEUE_EMAIL),
        getQueueToken(QUEUE_STORAGE),
        getQueueToken(QUEUE_KYC),
      ],
      useFactory: (...queues: Queue[]) => queues,
    },
  ],
})
export class WorkerModule {}
