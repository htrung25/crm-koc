import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthEntity } from '../auth/entities/auth.entity';
import { BrandProfile } from './entities/brand-profile.entity';
import { BrandProfileService } from './brand-profile.service';
import { BrandProfileController } from './brand-profile.controller';
import { SecurityModule } from '../../security/security.module';
import { AccountDeletionService } from '../auth/account-deletion.service';
import { CreatorProfile } from '../creator/entities/creator-profile.entity';
import { SocialAccount } from '../creator/entities/social-account.entity';
import { CampaignController } from './campaign.controller';
import { CampaignService } from './campaign.service';
import { CampaignSubmitService } from './campaign-submit.service';
import { CampaignTransitionService } from './campaign-transition.service';
import { Campaign } from './entities/campaign.entity';
import { CampaignAsset } from './entities/campaign-asset.entity';
import { CampaignCategory } from './entities/campaign-category.entity';
import { CampaignDeliverable } from './entities/campaign-deliverable.entity';
import { CampaignReviewSubmission } from './entities/campaign-review-submission.entity';
import { CampaignStatusHistory } from './entities/campaign-status-history.entity';
import { KycModule } from '../kyc/kyc.module';
import { Collaboration } from '../collaboration/entities/collaboration.entity';
import { PaymentModule } from '../payment/payment.module';
import { Escrow } from '../payment/entities/escrow.entity';
import { CampaignApplication } from '../collaboration/entities/campaign-application.entity';
import { SystemConfigurationModule } from '../system-configuration/system-configuration.module';
import { CampaignAssetController } from './campaign-asset.controller';
import { CampaignAssetService } from './campaign-asset.service';
import { CampaignAssetUploadInterceptor } from '../../common/interceptors/campaign-asset-upload.interceptor';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BrandProfile,
      AuthEntity,
      Campaign,
      CampaignCategory,
      CampaignDeliverable,
      CampaignAsset,
      CampaignStatusHistory,
      CampaignReviewSubmission,
      Collaboration,
      CampaignApplication,
      Escrow,
      CreatorProfile,
      SocialAccount,
    ]),
    SecurityModule,
    KycModule,
    SystemConfigurationModule,
    PaymentModule,
  ],
  controllers: [
    BrandProfileController,
    CampaignController,
    CampaignAssetController,
  ],

  providers: [
    BrandProfileService,
    CampaignService,
    CampaignTransitionService,
    CampaignSubmitService,
    CampaignAssetService,
    CampaignAssetUploadInterceptor,
    // File ở auth/ nhưng khai ở đây: AuthModule import BrandModule, khai ở Auth sẽ thành vòng.
    AccountDeletionService,
  ],

  exports: [
    BrandProfileService,
    CampaignService,
    CampaignTransitionService,
    AccountDeletionService,
  ],
})
export class BrandModule {}
