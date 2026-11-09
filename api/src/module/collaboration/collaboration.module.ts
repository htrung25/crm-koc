import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityModule } from '../../security/security.module';
import { AuthEntity } from '../auth/entities/auth.entity';
import { BrandModule } from '../brand/brand.module';
import { CreatorModule } from '../creator/creator.module';
import { Campaign } from '../brand/entities/campaign.entity';
import { SocialAccount } from '../creator/entities/social-account.entity';
import { SystemConfigurationModule } from '../system-configuration/system-configuration.module';
import { PaymentModule } from '../payment/payment.module';
import { Collaboration } from './entities/collaboration.entity';
import { CollaborationService } from './collaboration.service';
import { BrandCollaborationController } from './brand-collaboration.controller';
import { CreatorCollaborationController } from './creator-collaboration.controller';
import { CampaignDeliverable } from '../brand/entities/campaign-deliverable.entity';
import { CampaignApplication } from './entities/campaign-application.entity';
import { CampaignApplicationService } from './campaign-application.service';
import { CreatorCampaignController } from './creator-campaign.controller';
import { BrandCampaignApplicationController } from './brand-campaign-application.controller';
import { AdminCollaborationController } from './admin-collaboration.controller';
import { AdminModule } from '../admin/admin.module';
import { IpWhitelistModule } from '../admin/ip-whitelist.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Collaboration,
      AuthEntity,
      Campaign,
      CampaignDeliverable,
      CampaignApplication,
      SocialAccount,
    ]),
    SecurityModule,
    BrandModule,
    CreatorModule,
    SystemConfigurationModule,
    PaymentModule,
    // AuditLogService cho phán quyết tranh chấp.
    AdminModule,
    // Guard được dựng trong context của module khai controller.
    IpWhitelistModule,
  ],
  controllers: [
    AdminCollaborationController,
    BrandCollaborationController,
    CreatorCollaborationController,
    CreatorCampaignController,
    BrandCampaignApplicationController,
  ],
  providers: [CollaborationService, CampaignApplicationService],
  exports: [CollaborationService],
})
export class CollaborationModule {}
