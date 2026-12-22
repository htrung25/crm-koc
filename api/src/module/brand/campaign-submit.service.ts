import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../common/enum/admin-notification.enum';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { firstBusinessCode } from '../../common/util/business-code.util';
import {
  ECampaignActorType,
  ECampaignStatus,
} from '../../common/enum/campaign.enum';
import { ERole } from '../../common/enum/roles.enum';
import { notifyAdmins } from '../admin/util/admin-notification.util';
import { BRAND_KYC_TIERS } from '../kyc/constants/kyc.constants';
import { KycService } from '../kyc/kyc.service';
import { DepositService } from '../payment/deposit.service';
import { EscrowService } from '../payment/escrow.service';
import { CampaignService } from './campaign.service';
import type { CancelCampaignDto } from './dto/cancel-campaign.dto';
import { CampaignTransitionService } from './campaign-transition.service';
import {
  CAMPAIGN_SNAPSHOT_EXCLUDED_COLUMNS,
  CAMPAIGN_STATUS_LABEL,
  EDITABLE_CAMPAIGN_STATUSES,
  NON_RESUBMITTABLE_REJECT_REASONS,
} from './constants/campaign.constants';
import { Campaign } from './entities/campaign.entity';
import { CampaignAsset } from './entities/campaign-asset.entity';
import { CampaignCategory } from './entities/campaign-category.entity';
import { CampaignDeliverable } from './entities/campaign-deliverable.entity';
import { CampaignReviewSubmission } from './entities/campaign-review-submission.entity';
import type {
  CampaignAppliedPolicy,
  CampaignIssue,
  CampaignSnapshot,
} from './types/campaign.types';

import type { CampaignSubmitResult } from './interfaces/campaign-submit.interfaces';

@Injectable()
export class CampaignSubmitService {
  constructor(
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(CampaignReviewSubmission)
    private readonly submissionRepository: Repository<CampaignReviewSubmission>,
    private readonly campaignService: CampaignService,
    private readonly transitionService: CampaignTransitionService,
    private readonly kycService: KycService,
    private readonly escrowService: EscrowService,
    private readonly depositService: DepositService,
  ) {}

  async submit(
    brandId: string,
    id: string,
    expectedVersion: number,
  ): Promise<CampaignSubmitResult> {
    try {
      return await this.submitInTransaction(brandId, id, expectedVersion);
    } catch (error) {
      throw await this.withTopUp(error, brandId);
    }
  }

  async cancel(
    brandId: string,
    id: string,
    dto: CancelCampaignDto,
  ): Promise<Campaign> {
    const campaign = await this.campaignRepository.findOne({
      where: { id, brandId },
      select: { id: true, status: true },
    });
    if (!campaign) {
      throw new NotFoundException('campaign does not exist');
    }
    const note = dto.note?.trim();
    return this.transitionService.apply({
      campaignId: id,
      brandId,
      expectedVersion: dto.expectedVersion,
      expectedStatus: campaign.status,
      next: ECampaignStatus.CANCELLED,
      actor: { type: ECampaignActorType.BRAND, id: brandId },
      patch: { cancelReasonCode: dto.reasonCode, cancelNote: note ?? null },
      reasonCode: dto.reasonCode,
      note,
    });
  }

  // Rút khỏi hàng chờ duyệt. Lượt nộp đang open bị vô hiệu trong transition.
  async withdraw(
    brandId: string,
    id: string,
    expectedVersion: number,
  ): Promise<Campaign> {
    return this.transitionService.apply({
      campaignId: id,
      brandId,
      expectedVersion,
      expectedStatus: ECampaignStatus.PENDING_APPROVAL,
      next: ECampaignStatus.DRAFT,
      actor: { type: ECampaignActorType.BRAND, id: brandId },
    });
  }

  // Đóng tuyển trước hạn: huỷ lời mời PENDING, hoàn phần ký quỹ trống.
  async closeRecruitment(
    brandId: string,
    id: string,
    expectedVersion: number,
  ): Promise<Campaign> {
    return this.transitionService.closeRecruitment(
      brandId,
      id,
      expectedVersion,
    );
  }

  async complete(
    brandId: string,
    id: string,
    expectedVersion: number,
  ): Promise<Campaign> {
    return this.transitionService.complete(
      id,
      { type: ECampaignActorType.BRAND, id: brandId },
      expectedVersion,
    );
  }

  // Ví thiếu tiền: kèm lệnh nạp đúng số còn thiếu để brand quét QR rồi gửi lại.
  private async withTopUp(error: unknown, brandId: string): Promise<unknown> {
    if (!(error instanceof UnprocessableEntityException)) return error;
    const body = error.getResponse() as {
      businessCode?: EBusinessCode;
      shortfall?: string;
    };
    if (body.businessCode !== EBusinessCode.CAMPAIGN_INSUFFICIENT_BALANCE) {
      return error;
    }
    // ponytail: mỗi lần gửi lại khi còn thiếu tạo thêm một lệnh nạp pending;
    // dùng lại lệnh cùng số tiền nếu thấy rác.
    const deposit = await this.depositService
      .createSepayDeposit(brandId, ERole.BRAND, { amount: body.shortfall! })
      .catch(() => null);
    return new UnprocessableEntityException({ ...body, deposit });
  }

  @Transactional()
  private async submitInTransaction(
    brandId: string,
    id: string,
    expectedVersion: number,
  ): Promise<CampaignSubmitResult> {
    const campaign = await this.campaignRepository.findOne({
      where: { id, brandId },
      // Same lock as asset writes: snapshot and historical retention are atomic.
      lock: { mode: 'pessimistic_write' },
    });
    if (!campaign) {
      throw new NotFoundException('campaign does not exist');
    }

    if (campaign.version !== expectedVersion) {
      throw new ConflictException({
        businessCode: EBusinessCode.CAMPAIGN_VERSION_CONFLICT,
        message: 'campaign version has changed',
        version: campaign.version,
      });
    }

    this.assertSubmittable(campaign);
    await this.assertResubmitAllowed(campaign);
    await this.assertBrandVerified(brandId);

    const input = await this.campaignService.loadValidationInput(campaign);
    const { deliverables, assets, category, config } = input;

    const { errors } = await this.campaignService.validateCampaign(
      input,
      'submit',
    );
    if (errors.length > 0) {
      throw this.validationError(errors);
    }
    await this.assertBudgetFunded(brandId, campaign);

    const appliedPolicy = await this.buildAppliedPolicy(
      campaign,
      category,
      config,
    );

    const updated = await this.transitionService.apply({
      campaignId: id,
      brandId,
      expectedVersion,
      expectedStatus: campaign.status,
      next: ECampaignStatus.PENDING_APPROVAL,
      actor: { type: ECampaignActorType.BRAND, id: brandId },
      patch: { submittedAt: new Date() },
    });

    const revisionNumber = await this.nextRevisionNumber(id);
    // save() thay vì insert()
    const submission = await this.submissionRepository.save(
      this.submissionRepository.create({
        campaignId: id,
        revisionNumber,
        // Version SAU khi apply() tăng: đó mới là bản mà snapshot chụp lại.
        campaignVersion: updated.version,
        snapshot: this.buildSnapshot(campaign, deliverables, assets),
        appliedPolicy,
        submittedBy: brandId,
      }),
    );

    await notifyAdmins(this.submissionRepository, [
      {
        type: EAdminNotificationType.CAMPAIGN_SUBMITTED,
        resourceType: EAdminNotificationResource.CAMPAIGN,
        resourceId: id,
        payload: {
          submissionId: submission.id,
          revisionNumber,
          campaignCode: campaign.code,
          title: campaign.title,
          brandId,
        },
      },
    ]);

    return { campaign: updated, revisionNumber, submissionId: submission.id };
  }

  // Chỉ kiểm, chưa trừ: tiền chuyển vào ký quỹ lúc admin duyệt.
  private async assertBudgetFunded(
    brandId: string,
    campaign: Campaign,
  ): Promise<void> {
    const budget = campaign.cashBudget;
    if (!budget || BigInt(budget) <= 0n) return;
    const shortfall = await this.escrowService.shortfall(brandId, budget);
    if (shortfall > 0n) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_INSUFFICIENT_BALANCE,
        message: `wallet needs ${shortfall} more to cover the campaign budget of ${budget}`,
        required: budget,
        shortfall: shortfall.toString(),
      });
    }
  }

  private assertSubmittable(campaign: Campaign): void {
    if (!EDITABLE_CAMPAIGN_STATUSES.includes(campaign.status)) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_INVALID_TRANSITION,
        message: `campaign is ${CAMPAIGN_STATUS_LABEL[campaign.status]} and cannot be submitted for review`,
        status: campaign.status,
        version: campaign.version,
      });
    }
  }

  /** Lý do từ chối nằm ở hồ sơ duyệt gần nhất, không phải trên campaign. */
  private async assertResubmitAllowed(campaign: Campaign): Promise<void> {
    if (campaign.status !== ECampaignStatus.REJECTED) {
      return;
    }

    const last = await this.submissionRepository.findOne({
      where: { campaignId: campaign.id },
      order: { revisionNumber: 'DESC' },
      select: { id: true, reasonCode: true },
    });

    if (
      last?.reasonCode &&
      NON_RESUBMITTABLE_REJECT_REASONS.includes(last.reasonCode)
    ) {
      throw new ForbiddenException({
        businessCode: EBusinessCode.CAMPAIGN_RESUBMIT_FORBIDDEN,
        message: `campaign was rejected as ${last.reasonCode} and cannot be resubmitted`,
      });
    }
  }

  // Gửi campaign cần cả KYC cá nhân (tầng 1) lẫn doanh nghiệp (tầng 2).
  private async assertBrandVerified(brandId: string): Promise<void> {
    const missingTiers = await this.kycService.missingTiers(
      brandId,
      BRAND_KYC_TIERS,
    );
    if (missingTiers.length) {
      throw new ForbiddenException({
        businessCode: EBusinessCode.CAMPAIGN_BRAND_NOT_VERIFIED,
        message:
          'identity and business KYC must be verified to submit campaigns',
        missingTiers,
      });
    }
  }

  private validationError(
    errors: CampaignIssue[],
  ): UnprocessableEntityException {
    return new UnprocessableEntityException({
      businessCode: firstBusinessCode(errors),
      message: 'campaign is not ready to be submitted for review',
      errors,
    });
  }

  private async buildAppliedPolicy(
    campaign: Campaign,
    category: CampaignCategory | null,
    config: Record<string, unknown>,
  ): Promise<CampaignAppliedPolicy> {
    const floor = campaign.compensationType
      ? await this.campaignService.resolveCashFloor(config, {
          compensationType: campaign.compensationType,
        })
      : { value: null, sourceKey: null };

    return {
      capturedAt: new Date().toISOString(),
      cashFloor: {
        value: floor.value?.toString() ?? null,
        sourceKey: floor.sourceKey,
      },
      category: { id: category?.id ?? null, policy: category?.policy ?? null },
    };
  }

  /** Chụp theo GIÁ TRỊ. Tiền vốn đã là chuỗi vì cột bigint. */
  private buildSnapshot(
    campaign: Campaign,
    deliverables: CampaignDeliverable[],
    assets: CampaignAsset[],
  ): CampaignSnapshot {
    const content = Object.fromEntries(
      Object.entries(campaign).filter(
        ([column]) => !CAMPAIGN_SNAPSHOT_EXCLUDED_COLUMNS.includes(column),
      ),
    );

    return {
      campaign: content,
      deliverables: deliverables.map(({ id, campaignId, ...rest }) => ({
        ...rest,
        deliverableId: id,
      })),
      assets: assets.map((asset) => ({
        kind: asset.kind,
        position: asset.position,
        storageKey: asset.storageKey,
        originalName: asset.originalName,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        checksum: asset.checksum,
      })),
    };
  }

  private async nextRevisionNumber(campaignId: string): Promise<number> {
    const row = await this.submissionRepository
      .createQueryBuilder('submission')
      .select('MAX(submission.revision_number)', 'max')
      .where('submission.campaign_id = :campaignId', { campaignId })
      .getRawOne<{ max: string | null }>();

    return Number(row?.max ?? 0) + 1;
  }
}
