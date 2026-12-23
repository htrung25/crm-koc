import { AdminCampaignController } from './admin-campaign.controller';
import { AdminCampaignService } from './admin-campaign.service';
import { CampaignReviewController } from './campaign-review.controller';
import { CampaignReviewService } from './campaign-review.service';
import { BrandModule } from '../brand/brand.module';
import { KycModule } from '../kyc/kyc.module';
import { PaymentModule } from '../payment/payment.module';
import { Campaign } from '../brand/entities/campaign.entity';
import { CampaignCategory } from '../brand/entities/campaign-category.entity';
import { CampaignReviewSubmission } from '../brand/entities/campaign-review-submission.entity';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminService } from './admin-user.service';
import { AdminController } from './admin-user.controller';
import { AdminProfileController } from './admin-profile.controller';
import { AdminProfileService } from './admin-profile.service';
import { BrandListController } from './brand-list.controller';
import { BrandListService } from './brand-list.service';
import { CreatorListController } from './creator-list.controller';
import { CreatorListService } from './creator-list.service';
import { AdminUser } from './entities/admin-user.entity';
import { SuperAdminGuard } from './super-admin.guard';
import { SystemConfigurationController } from './system-configuration.controller';
import { SystemConfigurationModule } from '../system-configuration/system-configuration.module';
import { AuthEntity } from '../auth/entities/auth.entity';
import { SecurityModule } from '../../security/security.module';
import { IpWhitelistModule } from './ip-whitelist.module';
import { AuditLogController } from './audit-log.controller';
import { AuditLogService } from './audit-log.service';
import { AuditLog } from './entities/audit-log.entity';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { AdminCollaborationController } from './admin-collaboration.controller';
import { AdminCollaborationService } from './admin-collaboration.service';
import { AdminWithdrawalController } from './admin-withdrawal.controller';
import { AdminWithdrawalService } from './admin-withdrawal.service';
import { Withdrawal } from '../payment/entities/withdrawal.entity';
import { Wallet } from '../payment/entities/wallet.entity';
import { WalletTransaction } from '../payment/entities/wallet-transaction.entity';
import { QueueModule } from '../../infra/queue/queue.module';
import { AdminNotificationController } from './admin-notification.controller';
import { AdminNotificationService } from './admin-notification.service';
import { AdminNotification } from './entities/admin-notification.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AdminUser,
      AuthEntity,
      AuditLog,
      Campaign,
      CampaignCategory,
      CampaignReviewSubmission,
      Withdrawal,
      Wallet,
      WalletTransaction,
      AdminNotification,
    ]),
    SecurityModule,
    IpWhitelistModule,
    SystemConfigurationModule,
    BrandModule,
    KycModule,
    PaymentModule,
    CollaborationModule,
    QueueModule,
  ],
  controllers: [
    AdminCollaborationController,
    AdminWithdrawalController,
    AdminNotificationController,
    AdminController,
    AdminProfileController,
    BrandListController,
    CreatorListController,
    SystemConfigurationController,
    AuditLogController,
    CampaignReviewController,
    AdminCampaignController,
  ],
  providers: [
    AdminService,
    AdminProfileService,
    BrandListService,
    CreatorListService,
    SuperAdminGuard,
    AuditLogService,
    CampaignReviewService,
    AdminCampaignService,
    AdminCollaborationService,
    AdminWithdrawalService,
    AdminNotificationService,
  ],
  exports: [AdminService, AdminProfileService, AuditLogService],
})
export class AdminModule {}
