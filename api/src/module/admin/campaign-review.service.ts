import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { firstBusinessCode } from '../../common/util/business-code.util';
import {
  ECampaignActorType,
  ECampaignStatus,
  ECategoryPolicy,
  EReviewDecision,
  EReviewSubmissionStatus,
} from '../../common/enum/campaign.enum';
import {
  EAuditLogCategory,
  ELoginAction,
} from '../../common/enum/audit-log.enum';
import { BRAND_KYC_TIERS } from '../kyc/constants/kyc.constants';
import { ESortOrder } from '../../common/enum/sort-fields.enum';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { validateListQuery } from '../../common/util/list-query.util';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { AuditLogService } from './audit-log.service';
import { KycService } from '../kyc/kyc.service';
import { EscrowService } from '../payment/escrow.service';
import { SystemConfigurationService } from '../system-configuration/system-configuration.service';
import { CampaignService } from '../brand/campaign.service';
import { CampaignTransitionService } from '../brand/campaign-transition.service';
import { CAMPAIGN_CONFIG_GROUP } from '../brand/constants/campaign.constants';
import {
  ApproveCampaignDto,
  CampaignApprovedResponseDto,
} from './dto/approve-campaign.dto';
import { Campaign } from '../brand/entities/campaign.entity';
import { CampaignCategory } from '../brand/entities/campaign-category.entity';
import { CampaignDeliverable } from '../brand/entities/campaign-deliverable.entity';
import { CampaignAsset } from '../brand/entities/campaign-asset.entity';
import { CampaignReviewSubmission } from '../brand/entities/campaign-review-submission.entity';
import {
  CampaignIssue,
  CampaignSnapshot,
  CampaignValidationInput,
} from '../brand/types/campaign.types';
import {
  CampaignReviewDetailResponseDto,
  CampaignReviewDiffItemDto,
} from './dto/campaign-review-detail.dto';
import { CAMPAIGN_REVIEW_DIFF_IGNORED_KEYS } from './constants/campaign-review.constants';

@Injectable()
export class CampaignReviewService {
  constructor(
    @InjectRepository(Campaign)
    private readonly campaigns: Repository<Campaign>,
    @InjectRepository(CampaignReviewSubmission)
    private readonly submissions: Repository<CampaignReviewSubmission>,
    @InjectRepository(CampaignCategory)
    private readonly categories: Repository<CampaignCategory>,
    private readonly campaignService: CampaignService,
    private readonly transitions: CampaignTransitionService,
    private readonly configuration: SystemConfigurationService,
    private readonly kyc: KycService,
    private readonly audit: AuditLogService,
    private readonly escrow: EscrowService,
  ) {}

  async findQueue(
    query: PaginationDto = {},
  ): Promise<PaginatedResult<CampaignReviewSubmission>> {
    const filters = validateListQuery(PaginationDto, query);
    const qb = this.submissions
      .createQueryBuilder('submission')
      .innerJoin('submission.campaign', 'campaign')
      .leftJoin('campaign.brand', 'brand')
      .leftJoin('campaign.category', 'category')
      .select([
        'submission.id',
        'submission.revisionNumber',
        'submission.campaignVersion',
        'submission.submittedAt',
        'campaign.id',
        'campaign.code',
        'campaign.title',
        'campaign.creatorCount',
        'campaign.cashBudget',
        'campaign.applicationDeadline',
        'brand.accountId',
        'brand.brandName',
        'category.id',
        'category.name',
      ])
      .where('submission.status = :open', {
        open: EReviewSubmissionStatus.OPEN,
      })
      .andWhere('campaign.status = :pending', {
        pending: ECampaignStatus.PENDING_APPROVAL,
      })
      .orderBy('submission.submittedAt', ESortOrder.ASC)
      .addOrderBy('submission.id', ESortOrder.ASC);
    return paginate(qb, filters);
  }

  async findOne(
    submissionId: string,
  ): Promise<CampaignReviewDetailResponseDto> {
    const submission = await this.submissions.findOneBy({ id: submissionId });
    if (!submission)
      throw new NotFoundException('campaign review does not exist');
    const campaign = await this.campaigns.findOneOrFail({
      where: { id: submission.campaignId },
      relations: { brand: true },
    });

    const content = this.hydrate(submission, campaign);
    // Cùng nguồn với approve: danh sách lỗi ở đây trùng lỗi approve sẽ trả.
    const config = await this.configuration.getByGroupFromDatabase(
      CAMPAIGN_CONFIG_GROUP,
    );
    const category = content.campaign.categoryId
      ? await this.categories.findOneBy({ id: content.campaign.categoryId })
      : null;
    const { errors } = await this.campaignService.validateCampaign(
      { ...content, config, category },
      'approve',
    );
    const automatedChecks = [
      ...(await this.preconditionIssues(campaign.brandId, content.campaign)),
      ...errors,
    ];

    const compensationType = content.campaign.compensationType;
    const floor = compensationType
      ? await this.campaignService.resolveCashFloor(config, {
          compensationType,
        })
      : null;
    const applied = submission.appliedPolicy;
    const latest = await this.submissions.findOne({
      where: { campaignId: campaign.id },
      order: { revisionNumber: 'DESC' },
      select: { id: true },
    });

    return {
      submission: {
        id: submission.id,
        revisionNumber: submission.revisionNumber,
        campaignVersion: submission.campaignVersion,
        status: submission.status,
        submittedAt: submission.submittedAt,
        submittedBy: submission.submittedBy,
        decision: submission.decision,
        decidedBy: submission.decidedBy,
        decidedAt: submission.decidedAt,
        reasonCode: submission.reasonCode,
      },
      campaign: {
        id: campaign.id,
        code: campaign.code,
        status: campaign.status,
        brandName: campaign.brand?.brandName ?? null,
      },
      snapshot: submission.snapshot as unknown as Record<string, unknown>,
      policy: {
        capturedAt: applied.capturedAt,
        cashFloor: this.compare(
          applied.cashFloor.value,
          floor?.value.toString() ?? null,
        ),
        cashFloorSourceKey: this.compare(
          applied.cashFloor.sourceKey,
          floor?.sourceKey ?? null,
        ),
        categoryPolicy: this.compare(
          applied.category.policy,
          category?.policy ?? null,
        ),
      },
      automatedChecks,
      manualChecks:
        category?.policy === ECategoryPolicy.RESTRICTED
          ? ['restrictedCategoryReviewed']
          : [],
      isLatestRevision: latest?.id === submission.id,
    };
  }

  /** null = không có bản trước để so (revision 1), controller trả 204. */
  async diff(
    submissionId: string,
    against?: number,
  ): Promise<CampaignReviewDiffItemDto[] | null> {
    const submission = await this.submissions.findOneBy({ id: submissionId });
    if (!submission)
      throw new NotFoundException('campaign review does not exist');
    if (against !== undefined && against >= submission.revisionNumber)
      throw new BadRequestException(
        `against must be lower than revision ${submission.revisionNumber}`,
      );
    const target = against ?? submission.revisionNumber - 1;
    if (target < 1) return null;
    const other = await this.submissions.findOneBy({
      campaignId: submission.campaignId,
      revisionNumber: target,
    });
    if (!other)
      throw new NotFoundException(`revision ${target} does not exist`);
    return this.diffSnapshots(other.snapshot, submission.snapshot);
  }

  @Transactional()
  async approve(
    submissionId: string,
    dto: ApproveCampaignDto,
    reviewerId: string,
  ): Promise<CampaignApprovedResponseDto> {
    const reference = await this.submissions.findOneBy({ id: submissionId });
    if (!reference)
      throw new NotFoundException('campaign review does not exist');

    // Luôn khóa campaign trước submission, cùng thứ tự với submit/withdraw.
    // Hai admin quyết định đồng thời: loser đọc lại trạng thái sau khi chờ khóa.
    const current = await this.campaigns.findOne({
      where: { id: reference.campaignId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!current) throw new NotFoundException('campaign does not exist');
    const submission = await this.submissions.findOne({
      where: { id: submissionId },
      lock: { mode: 'pessimistic_write' },
    });
    const latest = await this.submissions.findOne({
      where: { campaignId: current.id },
      order: { revisionNumber: 'DESC' },
      select: { id: true },
    });
    if (
      !submission ||
      submission.status !== EReviewSubmissionStatus.OPEN ||
      latest?.id !== submission.id ||
      current.status !== ECampaignStatus.PENDING_APPROVAL ||
      current.version !== dto.expectedCampaignVersion ||
      submission.campaignVersion !== current.version
    ) {
      throw this.conflict(
        'campaign review is stale or already decided',
        current,
      );
    }

    const content = this.hydrate(submission, current);
    // Đọc DB tại lúc quyết định; appliedPolicy cũ chỉ dùng giải thích, không cấp quyền.
    const config = await this.configuration.getByGroupFromDatabase(
      CAMPAIGN_CONFIG_GROUP,
    );
    const category = content.campaign.categoryId
      ? await this.categories.findOneBy({ id: content.campaign.categoryId })
      : null;
    const now = new Date();
    const missingTiers = await this.kyc.missingTiers(
      current.brandId,
      BRAND_KYC_TIERS,
    );
    if (missingTiers.length) {
      throw new ForbiddenException({
        businessCode: EBusinessCode.CAMPAIGN_BRAND_NOT_VERIFIED,
        message:
          'brand identity or business KYC is not verified or has expired',
        missingTiers,
      });
    }
    const { errors } = await this.campaignService.validateCampaign(
      { ...content, config, category },
      'approve',
      now,
    );
    if (errors.length) this.rejectValidation(errors, submission);
    if (
      category?.policy === ECategoryPolicy.RESTRICTED &&
      dto.checklistResult?.restrictedCategoryReviewed !== true
    ) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_CHECKLIST_INCOMPLETE,
        message: 'restricted category requires explicit manual review',
        errors: [
          {
            code: 'CAMPAIGN_CHECKLIST_INCOMPLETE',
            fieldPath: 'checklistResult.restrictedCategoryReviewed',
            message: 'must be confirmed for the current restricted category',
          },
        ],
      });
    }

    const updated = await this.transitions.apply({
      campaignId: current.id,
      expectedVersion: dto.expectedCampaignVersion,
      expectedStatus: ECampaignStatus.PENDING_APPROVAL,
      next: ECampaignStatus.APPROVED,
      actor: { type: ECampaignActorType.ADMIN, id: reviewerId },
      patch: { approvedAt: now },
    });
    // Cùng transaction: ví không đủ thì duyệt rollback, campaign giữ PENDING.
    const budget = content.campaign.cashBudget;
    if (budget && BigInt(budget) > 0n) {
      await this.escrow.lock(current.brandId, current.id, budget);
    }
    // Dòng submission đang bị khoá FOR UPDATE và đã kiểm OPEN ở trên.
    await this.submissions.update(
      { id: submission.id },
      {
        status: EReviewSubmissionStatus.DECIDED,
        decision: EReviewDecision.APPROVE,
        decidedBy: reviewerId,
        decidedAt: now,
        checklistResult: {
          restrictedCategoryReviewed:
            dto.checklistResult?.restrictedCategoryReviewed === true,
        },
      },
    );
    await this.audit.writeRequired({
      category: EAuditLogCategory.APPROVAL,
      action: ELoginAction.APPROVE,
      accountId: reviewerId,
      resourceType: 'campaign',
      resourceId: current.id,
      metadata: {
        submissionId: submission.id,
        revisionNumber: submission.revisionNumber,
        campaignVersion: updated.version,
      },
    });
    return {
      id: updated.id,
      submissionId: submission.id,
      revisionNumber: submission.revisionNumber,
      status: updated.status,
      version: updated.version,
      approvedAt: now,
    };
  }

  private async preconditionIssues(
    brandId: string,
    campaign: Campaign,
  ): Promise<CampaignIssue[]> {
    const issues: CampaignIssue[] = [];
    const missingTiers = await this.kyc.missingTiers(brandId, BRAND_KYC_TIERS);
    if (missingTiers.length) {
      issues.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_BRAND_NOT_VERIFIED],
        fieldPath: 'brand',
        message:
          'brand identity or business KYC is not verified or has expired',
        metadata: { missingTiers },
      });
    }
    const budget = campaign.cashBudget;
    if (budget && BigInt(budget) > 0n) {
      const shortfall = await this.escrow.shortfall(brandId, budget);
      if (shortfall > 0n) {
        issues.push({
          code: EBusinessCode[EBusinessCode.CAMPAIGN_INSUFFICIENT_BALANCE],
          fieldPath: 'cashBudget',
          message: `brand wallet needs ${shortfall} more to cover the budget`,
          metadata: { required: budget, shortfall: shortfall.toString() },
        });
      }
    }
    return issues;
  }

  private compare(atSubmission: string | null, current: string | null) {
    return { atSubmission, current, changed: atSubmission !== current };
  }

  private diffSnapshots(
    before: CampaignSnapshot,
    after: CampaignSnapshot,
  ): CampaignReviewDiffItemDto[] {
    const changes = this.diffFields('', before.campaign, after.campaign, []);
    type Row = Record<string, unknown>;
    const groups: [string, Row[], Row[]][] = [
      ['deliverables', before.deliverables, after.deliverables],
      ['assets', before.assets, after.assets],
    ];
    for (const [name, oldRows, newRows] of groups) {
      // Một bên thiếu deliverableId (snapshot cũ) thì cả hai ghép theo position.
      const byId = [...oldRows, ...newRows].every((row) => row.deliverableId);
      const key = (row: Row) =>
        JSON.stringify(
          byId ? row.deliverableId : (row.storageKey ?? row.position),
        );
      const oldByKey = new Map(
        oldRows.map((row, i) => [key(row), { row, i }] as const),
      );
      newRows.forEach((row, i) => {
        const old = oldByKey.get(key(row));
        oldByKey.delete(key(row));
        if (old) this.diffFields(`${name}[${i}].`, old.row, row, changes);
        else changes.push({ path: `${name}[${i}]`, before: null, after: row });
      });
      for (const { row, i } of oldByKey.values()) {
        changes.push({ path: `${name}[${i}]`, before: row, after: null });
      }
    }
    return changes;
  }

  private diffFields(
    prefix: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    changes: CampaignReviewDiffItemDto[],
  ): CampaignReviewDiffItemDto[] {
    for (const field of new Set([
      ...Object.keys(before),
      ...Object.keys(after),
    ])) {
      if (CAMPAIGN_REVIEW_DIFF_IGNORED_KEYS.includes(field)) continue;
      const [a, b] = [before[field] ?? null, after[field] ?? null];
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        changes.push({ path: `${prefix}${field}`, before: a, after: b });
      }
    }
    return changes;
  }

  private conflict(message: string, campaign: Campaign): ConflictException {
    return new ConflictException({
      businessCode: EBusinessCode.CAMPAIGN_VERSION_CONFLICT,
      message,
      status: campaign.status,
      version: campaign.version,
    });
  }

  private rejectValidation(
    errors: CampaignIssue[],
    submission: CampaignReviewSubmission,
  ): never {
    const issues = errors.map((issue) =>
      issue.code === 'CAMPAIGN_CASH_BELOW_FLOOR'
        ? {
            ...issue,
            metadata: {
              ...issue.metadata,
              previousFloor: submission.appliedPolicy.cashFloor.value,
              previousSourceKey: submission.appliedPolicy.cashFloor.sourceKey,
            },
          }
        : issue,
    );
    throw new UnprocessableEntityException({
      businessCode: firstBusinessCode(issues),
      message: 'campaign does not satisfy the current approval policy',
      errors: issues,
    });
  }

  private hydrate(
    submission: CampaignReviewSubmission,
    current: Campaign,
  ): Omit<CampaignValidationInput, 'config' | 'category'> {
    const snapshot = submission.snapshot;
    if (
      !snapshot?.campaign ||
      !Array.isArray(snapshot.deliverables) ||
      !Array.isArray(snapshot.assets)
    ) {
      throw this.conflict('campaign review snapshot is invalid', current);
    }
    const campaign = Object.assign(new Campaign(), snapshot.campaign, {
      id: current.id,
      brandId: current.brandId,
    });
    for (const field of [
      'recruitingStartAt',
      'applicationDeadline',
      'usageRightsUntil',
    ] as const) {
      campaign[field] = this.date(snapshot.campaign[field], current);
    }
    const deliverables = snapshot.deliverables.map((row) =>
      Object.assign(new CampaignDeliverable(), row, {
        contentSubmissionDeadline: this.date(
          row.contentSubmissionDeadline,
          current,
        ),
        publishDeadline: this.date(row.publishDeadline, current),
      }),
    );
    const assets = snapshot.assets.map((row) =>
      Object.assign(new CampaignAsset(), row),
    );
    return { campaign, deliverables, assets };
  }

  private date(value: unknown, campaign: Campaign): Date | null {
    if (value === null || value === undefined) return null;
    const date = typeof value === 'string' ? new Date(value) : null;
    if (!date || !Number.isFinite(date.getTime()))
      throw this.conflict(
        'campaign review snapshot contains an invalid date',
        campaign,
      );
    return date;
  }
}
