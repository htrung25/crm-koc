import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional, runOnTransactionCommit } from 'typeorm-transactional';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { firstBusinessCode } from '../../common/util/business-code.util';
import {
  ECampaignActorType,
  ECampaignRejectReason,
  ECampaignStatus,
  ECategoryPolicy,
  EReviewDecision,
  EReviewSubmissionStatus,
} from '../../common/enum/campaign.enum';
import { EAuditLogCategory } from '../../common/enum/audit-log.enum';
import { EmailQueueService } from '../../infra/email/email-queue.service';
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
  CampaignDecisionDto,
  CampaignDecisionResponseDto,
} from './dto/campaign-decision.dto';
import { Campaign } from '../brand/entities/campaign.entity';
import { CampaignCategory } from '../brand/entities/campaign-category.entity';
import { CampaignDeliverable } from '../brand/entities/campaign-deliverable.entity';
import { CampaignAsset } from '../brand/entities/campaign-asset.entity';
import { CampaignReviewSubmission } from '../brand/entities/campaign-review-submission.entity';
import { findSnapshotAsset } from '../../common/util/campaign-asset.util';
import { StorageService } from '../../infra/storage/storage.service';
import { ECampaignAssetKind } from '../../common/enum/campaign.enum';
import {
  CampaignIssue,
  CampaignSnapshot,
  CampaignValidationInput,
} from '../brand/types/campaign.types';
import {
  CampaignReviewDetailResponseDto,
  CampaignReviewDiffItemDto,
} from './dto/campaign-review-detail.dto';
import {
  CAMPAIGN_DECISION_AUDIT_ACTION,
  CAMPAIGN_DECISION_FIELDS,
  CAMPAIGN_DECISION_OPTIONAL_FIELDS,
  CAMPAIGN_DECISION_STATUS,
  CAMPAIGN_FEEDBACK_ROW_PATH_PATTERN,
  CAMPAIGN_REVIEW_DIFF_IGNORED_KEYS,
  MAX_CHANGE_REQUEST_ROUNDS,
} from './constants/campaign-review.constants';

@Injectable()
export class CampaignReviewService {
  private readonly logger = new Logger(CampaignReviewService.name);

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
    private readonly emailQueue: EmailQueueService,
    private readonly storage: StorageService,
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
        'category.policy',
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
    const history = await this.submissions.find({
      where: { campaignId: campaign.id },
      order: { revisionNumber: 'ASC' },
      select: {
        id: true,
        revisionNumber: true,
        campaignVersion: true,
        status: true,
        submittedAt: true,
        submittedBy: true,
        decision: true,
        decidedBy: true,
        decidedAt: true,
        reasonCode: true,
        feedbackItems: true,
      },
    });

    return {
      submission: history.find((item) => item.id === submission.id)!,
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
      isLatestRevision: history.at(-1)?.id === submission.id,
      history,
      changeRequestRoundsUsed: history.filter(
        (item) => item.decision === EReviewDecision.REQUEST_CHANGES,
      ).length,
      maxChangeRequestRounds: MAX_CHANGE_REQUEST_ROUNDS,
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

  async readAsset(
    submissionId: string,
    kind: ECampaignAssetKind,
    position: number,
  ) {
    const submission = await this.submissions.findOneBy({ id: submissionId });
    if (!submission)
      throw new NotFoundException('campaign review does not exist');
    const asset = findSnapshotAsset(submission.snapshot, kind, position);
    return {
      asset,
      streamResult: await this.storage.getStream(asset.storageKey),
    };
  }

  @Transactional()
  async decide(
    submissionId: string,
    dto: CampaignDecisionDto,
    reviewerId: string,
  ): Promise<CampaignDecisionResponseDto> {
    const misplaced = CAMPAIGN_DECISION_OPTIONAL_FIELDS.filter(
      (field) =>
        dto[field] !== undefined &&
        !CAMPAIGN_DECISION_FIELDS[dto.decision].includes(field),
    );
    if (misplaced.length) {
      throw new BadRequestException(
        `${misplaced.join(', ')} not allowed for decision ${dto.decision}`,
      );
    }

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

    const now = new Date();
    let budget: string | null = null;
    if (dto.decision === EReviewDecision.APPROVE) {
      budget = await this.assertApprovable(submission, current, dto, now);
    } else if (dto.decision === EReviewDecision.REQUEST_CHANGES) {
      await this.assertChangeRequest(submission, dto);
    } else {
      this.assertRejection(submission, dto);
    }

    const updated = await this.transitions.apply({
      campaignId: current.id,
      expectedVersion: dto.expectedCampaignVersion,
      expectedStatus: ECampaignStatus.PENDING_APPROVAL,
      next: CAMPAIGN_DECISION_STATUS[dto.decision],
      actor: { type: ECampaignActorType.ADMIN, id: reviewerId },
      patch:
        dto.decision === EReviewDecision.APPROVE
          ? { approvedAt: now }
          : undefined,
      reasonCode: dto.reasonCode,
    });
    // Cùng transaction: ví không đủ thì duyệt rollback, campaign giữ PENDING.
    if (budget) {
      await this.escrow.lock(current.brandId, current.id, budget);
    }
    // Dòng submission đang bị khoá FOR UPDATE và đã kiểm OPEN ở trên.
    await this.submissions.update(
      { id: submission.id },
      {
        status: EReviewSubmissionStatus.DECIDED,
        decision: dto.decision,
        decidedBy: reviewerId,
        decidedAt: now,
        reasonCode: dto.reasonCode ?? null,
        checklistResult:
          dto.decision === EReviewDecision.APPROVE
            ? {
                restrictedCategoryReviewed:
                  dto.checklistResult?.restrictedCategoryReviewed === true,
              }
            : undefined,
        feedbackItems: dto.feedbackItems?.length
          ? dto.feedbackItems.map(({ fieldPath, message }) => ({
              fieldPath,
              message,
            }))
          : null,
      },
    );
    await this.audit.writeRequired({
      category: EAuditLogCategory.APPROVAL,
      action: CAMPAIGN_DECISION_AUDIT_ACTION[dto.decision],
      accountId: reviewerId,
      resourceType: 'campaign',
      resourceId: current.id,
      metadata: {
        submissionId: submission.id,
        revisionNumber: submission.revisionNumber,
        campaignVersion: updated.version,
        ...(dto.reasonCode && { reasonCode: dto.reasonCode }),
      },
    });
    // Sau commit: rollback thì không báo brand một quyết định không tồn tại.
    runOnTransactionCommit(() => {
      this.emailQueue
        .enqueueCampaignDecision(submission.id)
        .catch((error: unknown) =>
          this.logger.error(
            `enqueue decision email failed for submission ${submission.id}`,
            error as Error,
          ),
        );
    });
    return {
      id: updated.id,
      submissionId: submission.id,
      revisionNumber: submission.revisionNumber,
      decision: dto.decision,
      status: updated.status,
      version: updated.version,
      approvedAt: dto.decision === EReviewDecision.APPROVE ? now : null,
    };
  }

  /** Luật chỉ của approve; trả cash_budget cần khoá ký quỹ. */
  private async assertApprovable(
    submission: CampaignReviewSubmission,
    current: Campaign,
    dto: CampaignDecisionDto,
    now: Date,
  ): Promise<string | null> {
    const content = this.hydrate(submission, current);
    // Đọc DB tại lúc quyết định; appliedPolicy cũ chỉ dùng giải thích, không cấp quyền.
    const config = await this.configuration.getByGroupFromDatabase(
      CAMPAIGN_CONFIG_GROUP,
    );
    const category = content.campaign.categoryId
      ? await this.categories.findOneBy({ id: content.campaign.categoryId })
      : null;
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
    const budget = content.campaign.cashBudget;
    if (
      (budget === null || BigInt(budget) <= 0n) &&
      !errors.some((issue) => issue.fieldPath === 'cashBudget')
    ) {
      errors.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_CASH_BELOW_FLOOR],
        fieldPath: 'cashBudget',
        message: 'campaign budget must be greater than 0 to lock escrow',
      });
    }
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
    return budget;
  }

  private async assertChangeRequest(
    submission: CampaignReviewSubmission,
    dto: CampaignDecisionDto,
  ): Promise<void> {
    const rounds = await this.submissions.countBy({
      campaignId: submission.campaignId,
      decision: EReviewDecision.REQUEST_CHANGES,
    });
    if (rounds >= MAX_CHANGE_REQUEST_ROUNDS) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_REVIEW_ROUNDS_EXCEEDED,
        message: `campaign already had ${rounds} change requests; approve or reject it`,
        maxRounds: MAX_CHANGE_REQUEST_ROUNDS,
      });
    }
    if (!dto.feedbackItems?.length) throw this.feedbackEmpty('request_changes');
    this.assertFeedbackPaths(submission, dto);
  }

  private assertRejection(
    submission: CampaignReviewSubmission,
    dto: CampaignDecisionDto,
  ): void {
    if (!dto.reasonCode) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_REJECT_REASON_REQUIRED,
        message: 'reject requires reasonCode',
      });
    }
    // "other" không tự giải thích: brand phải biết lý do cụ thể.
    if (
      dto.reasonCode === ECampaignRejectReason.OTHER &&
      !dto.feedbackItems?.length
    ) {
      throw this.feedbackEmpty('reject with reasonCode=other');
    }
    this.assertFeedbackPaths(submission, dto);
  }

  private feedbackEmpty(context: string): UnprocessableEntityException {
    return new UnprocessableEntityException({
      businessCode: EBusinessCode.CAMPAIGN_REVIEW_FEEDBACK_EMPTY,
      message: `${context} requires at least one feedback item`,
    });
  }

  // fieldPath phải trỏ vào bản đã gửi, không thì FE của brand không biết tô chỗ nào.
  private assertFeedbackPaths(
    submission: CampaignReviewSubmission,
    dto: CampaignDecisionDto,
  ): void {
    const { campaign, deliverables, assets } = submission.snapshot;
    const has = (row: unknown, field: string) =>
      typeof row === 'object' &&
      row !== null &&
      Object.hasOwn(row, field) &&
      !CAMPAIGN_REVIEW_DIFF_IGNORED_KEYS.includes(field);
    const unknownPaths = (dto.feedbackItems ?? [])
      .map((item) => item.fieldPath)
      .filter((path) => {
        const match = path.match(CAMPAIGN_FEEDBACK_ROW_PATH_PATTERN);
        if (!match) return !has(campaign, path);
        const row = (match[1] === 'assets' ? assets : deliverables)[
          Number(match[2])
        ];
        return !row || (match[3] !== undefined && !has(row, match[3]));
      });
    if (unknownPaths.length) {
      throw new BadRequestException(
        `fieldPath not in the submitted campaign: ${unknownPaths.join(', ')}`,
      );
    }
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
