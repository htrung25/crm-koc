import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { v7 as uuidv7 } from 'uuid';
import type { RedisClientType } from 'redis';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { definedOnly } from '../../common/util/object.util';
import {
  ECampaignAction,
  ECampaignActorType,
  ECampaignAssetKind,
  ECampaignPhase,
  ECampaignStatus,
  ECategoryPolicy,
  ECompensationType,
  EPricingModel,
  EUsageRightsKind,
} from '../../common/enum/campaign.enum';
import { ESocialPlatform } from '../../common/enum/social-platform.enum';
import { REDIS_CLIENT, redisKeys } from '../../infra/redis/redis.module';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { fromCents, toCents } from '../../common/util/money.util';
import {
  ALL_CAMPAIGN_STATUSES,
  CAMPAIGN_CODE_ALPHABET,
  CAMPAIGN_CODE_LENGTH,
  CAMPAIGN_CODE_MAX_ATTEMPTS,
  CAMPAIGN_CODE_PREFIX,
  CAMPAIGN_CONFIG_GROUP,
  CAMPAIGN_CONFIG_KEY,
  CAMPAIGN_IDEMPOTENCY_TTL_SECONDS,
  CAMPAIGN_LIST_FIELDS,
  CAMPAIGN_NON_CORE_FIELDS,
  CAMPAIGN_STATUS_LABEL,
  CAMPAIGN_TRANSITION_ACTIONS,
  CAMPAIGN_TRANSITIONS,
  EDITABLE_CAMPAIGN_STATUSES,
  MAX_PRODUCT_IMAGES_FALLBACK,
  MAX_UNFINISHED_CAMPAIGNS_PER_BRAND,
  MIN_HOURS_BEFORE_APPLICATION_DEADLINE,
  PLATFORM_CONTENT_TYPES,
  UNFINISHED_CAMPAIGN_STATUSES,
} from './constants/campaign.constants';
import { CampaignTransitionService } from './campaign-transition.service';
import { campaignWizardStep } from '../../common/util/campaign-wizard.util';
import { firstBusinessCode } from '../../common/util/business-code.util';
import { Campaign } from './entities/campaign.entity';
import { CampaignDeliverable } from './entities/campaign-deliverable.entity';
import { CampaignAsset } from './entities/campaign-asset.entity';
import { CampaignCategory } from './entities/campaign-category.entity';
import { CampaignReviewSubmission } from './entities/campaign-review-submission.entity';
import { Escrow } from '../payment/entities/escrow.entity';
import { SystemConfigurationService } from '../system-configuration/system-configuration.service';
import type { DeliverableItemDto } from './dto/sync-deliverables.dto';
import { CampaignFilterDto } from './dto/campaign-filter.dto';
import { isUUID } from 'class-validator';
import {
  applyEqualityFilters,
  validateListQuery,
} from '../../common/util/list-query.util';
import { paginate, PaginatedResult } from '../../common/util/pagination.util';
import { ESortField, ESortOrder } from '../../common/enum/sort-fields.enum';
import type { UpdateCampaignDto } from './dto/update-campaign.dto';
import type {
  CampaignListItem,
  CampaignIssue,
  CampaignValidationInput,
  CampaignValidationMode,
  CampaignValidationResult,
  CashFloorInput,
  CashFloorResolution,
} from './types/campaign.types';

/** Campaign kèm deliverables, cho màn khôi phục phiên làm việc. */
import type {
  CampaignDeliverablesSync,
  CampaignDetail,
} from './interfaces/campaign-service.interfaces';
export type { CampaignDetail } from './interfaces/campaign-service.interfaces';

@Injectable()
export class CampaignService {
  private readonly logger = new Logger(CampaignService.name);

  constructor(
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(CampaignDeliverable)
    private readonly deliverableRepository: Repository<CampaignDeliverable>,
    @Inject(REDIS_CLIENT)
    private readonly redis: RedisClientType,
    @InjectRepository(CampaignAsset)
    private readonly assetRepository: Repository<CampaignAsset>,
    @InjectRepository(CampaignCategory)
    private readonly categoryRepository: Repository<CampaignCategory>,
    private readonly configService: SystemConfigurationService,
    @InjectRepository(Escrow)
    private readonly escrowRepository: Repository<Escrow>,
    @InjectRepository(CampaignReviewSubmission)
    private readonly reviewRepository: Repository<CampaignReviewSubmission>,
    private readonly transitionService: CampaignTransitionService,
  ) {}

  async findAll(
    brandId: string,
    query: CampaignFilterDto = {},
  ): Promise<PaginatedResult<CampaignListItem>> {
    if (typeof brandId !== 'string' || !isUUID(brandId)) {
      throw new BadRequestException('invalid brandId');
    }
    const filters = validateListQuery(CampaignFilterDto, query);
    const sortBy = filters.sortBy ?? ESortField.UPDATED_AT;
    const sortOrder = filters.sortOrder ?? ESortOrder.DESC;

    // brand_id luôn nằm trong WHERE, không phụ thuộc query: brand chỉ thấy
    // campaign của chính mình.
    const qb = this.campaignRepository
      .createQueryBuilder('campaign')
      .select(CAMPAIGN_LIST_FIELDS.map((f) => `campaign.${f}`))
      .where('campaign.brandId = :brandId', { brandId });

    applyEqualityFilters(qb, 'campaign', { status: filters.status });

    // sortBy đã qua IsIn nên chỉ tên cột do server định nghĩa lọt vào SQL.
    qb.orderBy(`campaign.${sortBy}`, sortOrder, 'NULLS LAST').addOrderBy(
      'campaign.id',
      ESortOrder.ASC,
    );

    const page = await paginate(qb, filters);
    const now = new Date();
    return {
      ...page,
      data: page.data.map((campaign) => ({
        ...campaign,
        availableActions: this.availableActions(campaign, now),
      })),
    };
  }

  // Mở lại campaign: deliverables, asset, cảnh báo nháp, hành động, giai đoạn, ký quỹ.
  async findDetail(brandId: string, id: string): Promise<CampaignDetail> {
    const campaign = await this.campaignRepository.findOne({
      where: { id, brandId },
    });
    if (!campaign) {
      throw new NotFoundException('campaign does not exist');
    }

    const [input, escrow, latestReview] = await Promise.all([
      this.loadValidationInput(campaign),
      this.escrowRepository.findOneBy({ campaignId: id }),
      this.reviewRepository.findOne({
        where: { campaignId: id },
        select: {
          revisionNumber: true,
          status: true,
          decision: true,
          reasonCode: true,
          feedbackItems: true,
          decidedAt: true,
        },
        order: { revisionNumber: 'DESC' },
      }),
    ]);
    const warnings = EDITABLE_CAMPAIGN_STATUSES.includes(campaign.status)
      ? (await this.validateCampaign(input, 'draft')).warnings
      : [];
    const now = new Date();
    return {
      campaign,
      deliverables: input.deliverables,
      assets: input.assets,
      warnings,
      availableActions: this.availableActions(campaign, now),
      phase: this.phase(campaign, now),
      escrow: escrow && {
        held: escrow.heldAmount,
        reserved: escrow.reservedAmount,
        free: fromCents(
          toCents(escrow.heldAmount) - toCents(escrow.reservedAmount),
        ),
        closedAt: escrow.closedAt,
      },
      latestReview,
    };
  }

  // Chỉ là gợi ý cho UI: endpoint vẫn tự kiểm điều kiện của mình.
  private availableActions(
    campaign: Pick<Campaign, 'status' | 'applicationDeadline'>,
    now: Date,
  ): ECampaignAction[] {
    // APPROVED chỉ sửa được field non-core
    const actions =
      EDITABLE_CAMPAIGN_STATUSES.includes(campaign.status) ||
      campaign.status === ECampaignStatus.APPROVED
        ? [ECampaignAction.EDIT]
        : [];
    const named = CAMPAIGN_TRANSITION_ACTIONS[campaign.status] ?? {};
    for (const to of ALL_CAMPAIGN_STATUSES) {
      const action = named[to];
      const actors = CAMPAIGN_TRANSITIONS[campaign.status][to];
      if (action && actors?.includes(ECampaignActorType.BRAND)) {
        actions.push(action);
      }
    }
    if (this.phase(campaign, now) === ECampaignPhase.RECRUITING) {
      actions.push(ECampaignAction.CLOSE_RECRUITMENT);
    }
    return actions;
  }

  private phase(
    campaign: Pick<Campaign, 'status' | 'applicationDeadline'>,
    now: Date,
  ): ECampaignPhase | null {
    switch (campaign.status) {
      case ECampaignStatus.APPROVED:
        return campaign.applicationDeadline &&
          campaign.applicationDeadline > now
          ? ECampaignPhase.RECRUITING
          : ECampaignPhase.RUNNING;
      case ECampaignStatus.COMPLETED:
        return ECampaignPhase.COMPLETED;
      case ECampaignStatus.CANCELLED:
        return ECampaignPhase.CANCELLED;
      default:
        return null;
    }
  }

  async loadValidationInput(
    campaign: Campaign,
  ): Promise<CampaignValidationInput> {
    const deliverables = await this.deliverableRepository.find({
      where: { campaignId: campaign.id },
      order: { position: 'ASC' },
    });
    const assets = await this.assetRepository.find({
      where: { campaignId: campaign.id },
      order: { kind: 'ASC', position: 'ASC' },
    });
    const category = campaign.categoryId
      ? await this.categoryRepository.findOneBy({ id: campaign.categoryId })
      : null;
    const config = await this.configService.getByGroup(CAMPAIGN_CONFIG_GROUP);
    return { campaign, deliverables, assets, category, config };
  }

  async updateDraft(
    brandId: string,
    id: string,
    expectedVersion: number,
    dto: UpdateCampaignDto,
    revise = false,
  ): Promise<Campaign & { warnings: CampaignIssue[] }> {
    // Đọc trước rồi mới ghi là an toàn ở đây vì câu UPDATE vẫn mang
    // `version = :expectedVersion`: có ai chen vào giữa thì affected = 0.
    const current = await this.campaignRepository.findOne({
      where: { id, brandId },
    });
    if (!current) {
      throw new NotFoundException('campaign does not exist');
    }

    const patch = await this.toColumnPatch(dto);
    const merged = { ...current, ...patch };
    await this.assertStorable(patch, merged);
    const cashBudget = await this.computeCashBudget(merged);

    if (revise) {
      // Không có field core thì không có gì để duyệt lại: không đánh sập APPROVED vô ích.
      if (!this.coreFields(patch).length) {
        throw new BadRequestException(
          'revise=true requires at least one core field, edit non-core fields without it',
        );
      }
      const revised = await this.transitionService.revise(
        brandId,
        id,
        expectedVersion,
        { ...patch, cashBudget },
      );
      return this.withWarnings(revised);
    }
    if (current.status === ECampaignStatus.APPROVED) {
      this.assertNoCoreFields(patch);
    } else {
      await this.assertEditable(current);
    }

    const result = await this.campaignRepository
      .createQueryBuilder()
      .update(Campaign)
      .set({
        ...patch,
        cashBudget,
        version: () => '"version" + 1',
      })
      .where(
        'id = :id AND brand_id = :brandId AND version = :expectedVersion',
        {
          id,
          brandId,
          expectedVersion,
        },
      )
      .execute();

    if (!result.affected) {
      throw this.versionConflict(current);
    }

    return this.withWarnings(
      await this.campaignRepository.findOneByOrFail({ id }),
    );
  }

  // Lưu luôn thành công; warnings chỉ báo còn thiếu gì để gửi duyệt.
  private async withWarnings(
    saved: Campaign,
  ): Promise<Campaign & { warnings: CampaignIssue[] }> {
    if (!EDITABLE_CAMPAIGN_STATUSES.includes(saved.status)) {
      return { ...saved, warnings: [] };
    }
    const { warnings } = await this.validateCampaign(
      await this.loadValidationInput(saved),
      'draft',
    );
    return { ...saved, warnings };
  }

  private coreFields(patch: Partial<Campaign>): string[] {
    return Object.keys(patch).filter(
      (field) => !CAMPAIGN_NON_CORE_FIELDS.includes(field),
    );
  }

  private async assertStorable(
    patch: Partial<Campaign>,
    merged: Campaign,
  ): Promise<void> {
    const errors: CampaignIssue[] = [];
    if (
      patch.categoryId &&
      !(await this.categoryRepository.existsBy({ id: patch.categoryId }))
    ) {
      errors.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_CATEGORY_PROHIBITED],
        fieldPath: 'categoryId',
        message: 'category does not exist',
      });
    }

    const min = this.toBigInt(merged.minCashUnitPrice);
    const max = this.toBigInt(merged.maxCashUnitPrice);
    if (min !== null && max !== null && max < min) {
      errors.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_PRICE_RANGE_INVALID],
        fieldPath: 'maxCashUnitPrice',
        message: 'maximum price must not be lower than the minimum price',
      });
    }

    // Ngày trong patch còn là chuỗi ISO, ngày từ DB là Date.
    const { recruitingStartAt: start, applicationDeadline: deadline } = merged;
    if (start && deadline && new Date(deadline) <= new Date(start)) {
      errors.push({
        code: 'minDate',
        fieldPath: 'applicationDeadline',
        message: 'application deadline must be after recruiting start',
      });
    }

    if (!errors.length) return;
    throw new UnprocessableEntityException({
      businessCode: firstBusinessCode(errors),
      message: 'campaign cannot be saved',
      errors: errors.map((issue) => ({
        ...issue,
        wizardStep: campaignWizardStep(issue.fieldPath),
      })),
    });
  }

  // Trả đủ danh sách field core, không dừng ở field đầu.
  private assertNoCoreFields(patch: Partial<Campaign>): void {
    const locked = this.coreFields(patch);
    if (!locked.length) return;
    throw new UnprocessableEntityException({
      businessCode: EBusinessCode.CAMPAIGN_CORE_FIELD_LOCKED,
      message: 'these fields require re-approval',
      errors: locked.map((fieldPath) => ({
        code: 'CAMPAIGN_CORE_FIELD_LOCKED',
        fieldPath,
        message: 'changing this field requires re-approval',
        wizardStep: campaignWizardStep(fieldPath),
      })),
    });
  }

  @Transactional()
  async syncDeliverables(
    brandId: string,
    id: string,
    expectedVersion: number,
    items: DeliverableItemDto[],
    confirmClear = false,
  ): Promise<CampaignDeliverablesSync> {
    const current = await this.campaignRepository.findOne({
      where: { id, brandId },
    });
    if (!current) {
      throw new NotFoundException('campaign does not exist');
    }
    await this.assertEditable(current);
    await this.assertDeliverablePayload(id, items, confirmClear);

    const bumped = await this.campaignRepository
      .createQueryBuilder()
      .update(Campaign)
      .set({ version: () => '"version" + 1' })
      .where(
        'id = :id AND brand_id = :brandId AND version = :expectedVersion',
        {
          id,
          brandId,
          expectedVersion,
        },
      )
      .execute();

    if (!bumped.affected) {
      throw this.versionConflict(current);
    }

    // Sinh id trước cho dòng mới để cả mảng đồng nhất cột, nhờ đó ghi được
    // bằng MỘT câu upsert.
    const rows = items.map((item, index) => ({
      ...item,
      id: item.id ?? uuidv7(),
      campaignId: id,
      position: index + 1,
      updatedAt: new Date(),
    }));

    // Xoá trước: DELETE chỉ bỏ bớt nên không thể tạo ra trùng position.
    const keptIds = rows.map((row) => row.id);
    const remove = this.deliverableRepository
      .createQueryBuilder()
      .delete()
      .where('campaign_id = :id', { id });
    // Mảng rỗng thì bỏ hẳn mệnh đề: `NOT IN ()` không phải SQL hợp lệ.
    if (keptIds.length) {
      remove.andWhere('id NOT IN (:...keptIds)', { keptIds });
    }
    await remove.execute();

    if (rows.length) {
      await this.deliverableRepository.upsert(rows, { conflictPaths: ['id'] });
    }

    const saved = await this.campaignRepository.findOneByOrFail({ id });
    const input = await this.loadValidationInput(saved);
    const { warnings } = await this.validateCampaign(input, 'draft');
    return {
      deliverables: input.deliverables,
      version: saved.version,
      warnings,
    };
  }

  // Cần xác thực id thuộc đúng chiến dịch và gom toàn bộ lỗi validation để trả về 422 thay vì lỗi DB 500
  private async assertDeliverablePayload(
    campaignId: string,
    items: DeliverableItemDto[],
    confirmClear: boolean,
  ): Promise<void> {
    const owned = await this.deliverableRepository.find({
      where: { campaignId },
      select: { id: true },
    });

    if (items.length === 0) {
      if (owned.length && !confirmClear) {
        throw new UnprocessableEntityException({
          businessCode: EBusinessCode.UNKNOWN_ERROR,
          message: `clearing ${owned.length} deliverables needs confirmClear`,
          errors: [
            {
              code: 'confirmClearRequired',
              fieldPath: 'deliverables',
              message: 'send confirmClear=true to remove every deliverable',
              metadata: { existing: owned.length },
              wizardStep: campaignWizardStep('deliverables'),
            },
          ],
        });
      }
      return;
    }

    const ownedIds = new Set(owned.map((row) => row.id));
    const seen = new Set<string>();
    const errors: CampaignIssue[] = [];

    items.forEach((item, index) => {
      // Cùng luật, cùng code với deliverableIssues() để hai đường validate
      // không nói khác nhau. Không kiểm ở đây thì CHECK dưới DB ném 500.
      const submitBy = item.contentSubmissionDeadline;
      const publishBy = item.publishDeadline;
      if (submitBy && publishBy && new Date(publishBy) < new Date(submitBy)) {
        errors.push({
          code: 'minDate',
          fieldPath: `deliverables[${index}].publishDeadline`,
          message:
            'publish deadline must not be earlier than the content submission deadline',
        });
      }

      if (!item.id) return;
      if (seen.has(item.id)) {
        errors.push({
          code: 'duplicateId',
          fieldPath: `deliverables[${index}].id`,
          message: `id ${item.id} appears more than once`,
        });
        return;
      }
      seen.add(item.id);
      if (!ownedIds.has(item.id)) {
        errors.push({
          code: 'unknownId',
          fieldPath: `deliverables[${index}].id`,
          message: `id ${item.id} does not belong to this campaign`,
        });
      }
    });

    if (errors.length) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.UNKNOWN_ERROR,
        message: 'deliverable list is not valid for this campaign',
        errors: errors.map((issue) => ({
          ...issue,
          wizardStep: campaignWizardStep(issue.fieldPath),
        })),
      });
    }
  }

  // ------------------------------------------------------------- validation

  async validateCampaign(
    input: CampaignValidationInput,
    mode: CampaignValidationMode,
    now = new Date(),
  ): Promise<CampaignValidationResult> {
    const groups = await Promise.all([
      this.requiredFieldIssues(input),
      this.scheduleIssues(input, now, mode),
      this.deliverableIssues(input),
      this.platformCoverageIssue(input),
      this.moneyIssues(input),
      this.categoryIssues(input),
    ]);
    const issues = groups.flat().map((issue) => ({
      ...issue,
      wizardStep: campaignWizardStep(issue.fieldPath),
    }));

    return mode !== 'draft'
      ? { errors: issues, warnings: [] }
      : { errors: [], warnings: issues };
  }

  // Ngân sách tối thiểu của một campaign
  // eslint-disable-next-line @typescript-eslint/require-await
  async resolveCashFloor(
    config: Record<string, unknown>,
    input: CashFloorInput,
  ): Promise<CashFloorResolution> {
    const { cashFloorPrefix, cashFloorDefault } = CAMPAIGN_CONFIG_KEY;
    const keys = [
      `${cashFloorPrefix}.${input.compensationType}`,
      cashFloorDefault,
    ];
    for (const key of keys) {
      const raw = config[key];
      if (raw === undefined || raw === null) {
        continue;
      }
      return { value: this.toFloorAmount(key, raw), sourceKey: key };
    }

    // Thiếu khoá là lỗi cấu hình
    throw new ServiceUnavailableException(
      `missing cash floor configuration, tried: ${keys.join(', ')}`,
    );
  }

  /** Sàn phải là số nguyên không âm; sai kiểu thì hỏng to còn hơn bỏ qua. */
  private toFloorAmount(key: string, raw: unknown): bigint {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
      throw new ServiceUnavailableException(
        `configuration ${key} must be a non-negative integer, got ${JSON.stringify(raw)}`,
      );
    }
    return BigInt(raw);
  }

  private async requiredFieldIssues(
    input: CampaignValidationInput,
  ): Promise<CampaignIssue[]> {
    const { campaign, deliverables, assets, config } = input;
    const issues: CampaignIssue[] = [];

    const always: [string, unknown][] = [
      ['title', campaign.title],
      ['productDescription', campaign.productDescription],
      ['objective', campaign.objective],
      ['categoryId', campaign.categoryId],
      ['keyMessage', campaign.keyMessage],
      ['sellingPoints', campaign.sellingPoints],
      ['prohibitedContent', campaign.prohibitedContent],
      ['creatorCount', campaign.creatorCount],
      ['recruitingStartAt', campaign.recruitingStartAt],
      ['applicationDeadline', campaign.applicationDeadline],
      ['compensationType', campaign.compensationType],
      ['pricingModel', campaign.pricingModel],
      ['usageRightsScope', campaign.usageRightsScope],
      ['usageRightsKind', campaign.usageRightsKind],
      ['cancellationPolicy', campaign.cancellationPolicy],
    ];
    for (const [fieldPath, value] of always) {
      if (this.isBlank(value)) issues.push(this.missing(fieldPath));
    }

    if (
      campaign.usageRightsKind === EUsageRightsKind.FIXED &&
      this.isBlank(campaign.usageRightsUntil)
    ) {
      issues.push(this.missing('usageRightsUntil'));
    }

    if (deliverables.length === 0) {
      issues.push(this.missing('deliverables'));
    }

    const images = assets.filter(
      (asset) => asset.kind === ECampaignAssetKind.PRODUCT_IMAGE,
    );
    const maxImages = this.readPositiveInt(
      config[CAMPAIGN_CONFIG_KEY.maxProductImages],
      MAX_PRODUCT_IMAGES_FALLBACK,
    );
    if (images.length === 0) {
      issues.push(this.missing('productImages'));
    } else if (images.length > maxImages) {
      issues.push({
        code: 'arrayMaxSize',
        fieldPath: 'productImages',
        message: `at most ${maxImages} product images allowed, got ${images.length}`,
        metadata: { max: maxImages, actual: images.length },
      });
    }

    return [...issues, ...(await this.compensationRequiredIssues(campaign))];
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  private async compensationRequiredIssues(
    campaign: Campaign,
  ): Promise<CampaignIssue[]> {
    const issues: CampaignIssue[] = [];
    const { compensationType, pricingModel } = campaign;
    const hasCash = compensationType !== null;
    const hasProduct = compensationType === ECompensationType.HYBRID;

    if (hasCash && pricingModel === EPricingModel.FIXED) {
      if (this.isBlank(campaign.cashUnitPrice)) {
        issues.push(this.missing('cashUnitPrice'));
      }
    }
    if (hasCash && pricingModel === EPricingModel.NEGOTIABLE) {
      if (this.isBlank(campaign.minCashUnitPrice)) {
        issues.push(this.missing('minCashUnitPrice'));
      }
      if (this.isBlank(campaign.maxCashUnitPrice)) {
        issues.push(this.missing('maxCashUnitPrice'));
      }
    }
    if (hasProduct) {
      for (const key of ['description', 'quantity', 'delivery'] as const) {
        if (this.isBlank(campaign.productBenefit?.[key])) {
          issues.push(this.missing(`productBenefit.${key}`));
        }
      }
    }

    return issues;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  private async scheduleIssues(
    input: CampaignValidationInput,
    now: Date,
    mode: CampaignValidationMode,
  ): Promise<CampaignIssue[]> {
    const { recruitingStartAt, applicationDeadline } = input.campaign;
    const issues: CampaignIssue[] = [];

    // Chờ duyệt có thể làm mốc mở tuyển trôi qua; deadline còn lại vẫn kiểm.
    if (
      mode !== 'approve' &&
      recruitingStartAt &&
      recruitingStartAt.getTime() < now.getTime()
    ) {
      issues.push({
        code: 'minDate',
        fieldPath: 'recruitingStartAt',
        message: 'recruiting start must not be in the past',
      });
    }

    if (!applicationDeadline) return issues;

    const earliest =
      now.getTime() + MIN_HOURS_BEFORE_APPLICATION_DEADLINE * 60 * 60 * 1000;
    if (applicationDeadline.getTime() <= earliest) {
      issues.push({
        code: 'minDate',
        fieldPath: 'applicationDeadline',
        message: `application deadline must be at least ${MIN_HOURS_BEFORE_APPLICATION_DEADLINE} hours from now`,
        metadata: { minHours: MIN_HOURS_BEFORE_APPLICATION_DEADLINE },
      });
    }

    if (
      recruitingStartAt &&
      applicationDeadline.getTime() <= recruitingStartAt.getTime()
    ) {
      issues.push({
        code: 'minDate',
        fieldPath: 'applicationDeadline',
        message: 'application deadline must be after recruiting start',
      });
    }

    return issues;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  private async deliverableIssues(
    input: CampaignValidationInput,
  ): Promise<CampaignIssue[]> {
    const { applicationDeadline } = input.campaign;
    const issues: CampaignIssue[] = [];

    input.deliverables.forEach((deliverable, index) => {
      const path = `deliverables[${index}]`;
      for (const [field, value] of [
        ['contentType', deliverable.contentType],
        ['platform', deliverable.platform],
        ['quantity', deliverable.quantity],
        ['formatRequirements', deliverable.formatRequirements],
        ['contentSubmissionDeadline', deliverable.contentSubmissionDeadline],
        ['publishDeadline', deliverable.publishDeadline],
      ] as [string, unknown][]) {
        if (this.isBlank(value)) {
          issues.push(this.missing(`${path}.${field}`));
        }
      }

      const { platform, contentType } = deliverable;
      if (
        platform &&
        contentType &&
        !PLATFORM_CONTENT_TYPES[platform]?.includes(contentType)
      ) {
        issues.push({
          code: 'isEnum',
          fieldPath: `${path}.contentType`,
          message: `${platform} cannot publish ${contentType}`,
          metadata: { allowed: PLATFORM_CONTENT_TYPES[platform] },
        });
      }

      const submitBy = deliverable.contentSubmissionDeadline;
      const publishBy = deliverable.publishDeadline;

      if (
        submitBy &&
        applicationDeadline &&
        submitBy.getTime() <= applicationDeadline.getTime()
      ) {
        issues.push({
          code: 'minDate',
          fieldPath: `${path}.contentSubmissionDeadline`,
          message:
            'content submission deadline must be after the application deadline',
        });
      }

      if (submitBy && publishBy && publishBy.getTime() < submitBy.getTime()) {
        issues.push({
          code: 'minDate',
          fieldPath: `${path}.publishDeadline`,
          message:
            'publish deadline must not be earlier than the content submission deadline',
        });
      }
    });

    return issues;
  }

  /** BR-CAM-017: nơi công việc phải đăng luôn nằm trong tập nền tảng đã yêu cầu. */
  // eslint-disable-next-line @typescript-eslint/require-await
  private async platformCoverageIssue(
    input: CampaignValidationInput,
  ): Promise<CampaignIssue[]> {
    const required = new Set(
      input.deliverables
        .map((deliverable) => deliverable.platform)
        .filter((platform): platform is ESocialPlatform => platform !== null),
    );
    const declared = new Set(input.campaign.creatorPlatforms ?? []);
    const uncovered = [...required].filter(
      (platform) => !declared.has(platform),
    );

    if (uncovered.length === 0) return [];

    return [
      {
        code: EBusinessCode[EBusinessCode.CAMPAIGN_PLATFORM_MISMATCH],
        fieldPath: 'creatorPlatforms',
        message: `deliverables publish on ${uncovered.join(', ')} but creatorPlatforms does not list them`,
        metadata: { uncovered },
      },
    ];
  }

  private async moneyIssues(
    input: CampaignValidationInput,
  ): Promise<CampaignIssue[]> {
    const { campaign, config } = input;
    const { compensationType, pricingModel } = campaign;
    if (!compensationType || !pricingModel) return [];

    const issues: CampaignIssue[] = [];
    // Ký quỹ cần một con số chắc chắn lúc duyệt
    if (pricingModel === EPricingModel.NEGOTIABLE) {
      issues.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_PRICING_UNSUPPORTED],
        fieldPath: 'pricingModel',
        message:
          'negotiable pricing is no longer supported, set a fixed cashUnitPrice',
      });
    }
    const min = this.toBigInt(campaign.minCashUnitPrice);
    const max = this.toBigInt(campaign.maxCashUnitPrice);
    const unit = this.toBigInt(campaign.cashUnitPrice);

    if (min !== null && max !== null && max < min) {
      issues.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_PRICE_RANGE_INVALID],
        fieldPath: 'maxCashUnitPrice',
        message: 'maximum price must not be lower than the minimum price',
      });
    }

    // cash_budget là cột dẫn xuất; lệch công thức nghĩa là có đường ghi nào đó
    // đã bỏ qua service.
    if (pricingModel === EPricingModel.FIXED && unit !== null) {
      const expected =
        campaign.creatorCount === null
          ? null
          : BigInt(campaign.creatorCount) * unit;
      const actual = this.toBigInt(campaign.cashBudget);
      if (expected !== null && actual !== expected) {
        issues.push({
          code: EBusinessCode[EBusinessCode.CAMPAIGN_BUDGET_MISMATCH],
          fieldPath: 'cashBudget',
          message: `budget must equal ${campaign.creatorCount} × ${unit}`,
          metadata: { expected: expected.toString() },
        });
      }
    }

    // Sàn áp cho ngân sách cả campaign (số tiền ký quỹ)
    const budget = this.toBigInt(campaign.cashBudget);
    if (budget !== null) {
      const floor = await this.resolveCashFloor(config, { compensationType });
      if (budget < floor.value) {
        issues.push({
          code: EBusinessCode[EBusinessCode.CAMPAIGN_CASH_BELOW_FLOOR],
          fieldPath: 'cashBudget',
          message: `campaign budget ${budget} is below the minimum of ${floor.value}`,
          // sourceKey là thứ khiến thông báo giải thích được: brand thấy ngay
          // con số đó đến từ quy tắc nào.
          metadata: {
            floor: floor.value.toString(),
            sourceKey: floor.sourceKey,
          },
        });
      }
    }

    return issues;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  private async categoryIssues(
    input: CampaignValidationInput,
  ): Promise<CampaignIssue[]> {
    const { campaign, category } = input;
    if (!campaign.categoryId) return [];

    if (!category || !category.isActive) {
      return [
        {
          code: EBusinessCode[EBusinessCode.CAMPAIGN_CATEGORY_PROHIBITED],
          fieldPath: 'categoryId',
          message: 'category does not exist or is no longer active',
        },
      ];
    }

    // RESTRICTED KHÔNG chặn (BR-CAM-005): nó chỉ thêm mục cho checklist thủ công
    // của admin ở T09.
    if (category.policy === ECategoryPolicy.PROHIBITED) {
      return [
        {
          code: EBusinessCode[EBusinessCode.CAMPAIGN_CATEGORY_PROHIBITED],
          fieldPath: 'categoryId',
          message: 'this category is prohibited for campaigns',
        },
      ];
    }

    return [];
  }

  private isBlank(value: unknown): boolean {
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value.trim() === '';
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  private missing(fieldPath: string): CampaignIssue {
    return {
      code: 'isNotEmpty',
      fieldPath,
      message: `${fieldPath} is required to submit for review`,
    };
  }

  /** Cột bigint đọc ra là chuỗi, so sánh số phải ép qua BigInt. */
  private toBigInt(value: string | null): bigint | null {
    return value === null || value === undefined ? null : BigInt(value);
  }

  private readPositiveInt(raw: unknown, fallback: number): number {
    return typeof raw === 'number' && Number.isInteger(raw) && raw > 0
      ? raw
      : fallback;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  private async assertEditable(campaign: Campaign): Promise<void> {
    if (EDITABLE_CAMPAIGN_STATUSES.includes(campaign.status)) {
      return;
    }
    throw new UnprocessableEntityException({
      businessCode: EBusinessCode.CAMPAIGN_INVALID_TRANSITION,
      message: `campaign is ${CAMPAIGN_STATUS_LABEL[campaign.status]} and cannot be edited`,
      status: campaign.status,
      version: campaign.version,
    });
  }

  private versionConflict(current: Campaign): ConflictException {
    return new ConflictException({
      businessCode: EBusinessCode.CAMPAIGN_VERSION_CONFLICT,
      message: 'campaign was modified by another operation',
      status: current.status,
      version: current.version,
    });
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  private async computeCashBudget(campaign: Campaign): Promise<string | null> {
    if (
      campaign.pricingModel !== EPricingModel.FIXED ||
      campaign.creatorCount == null ||
      campaign.cashUnitPrice == null
    ) {
      return null;
    }
    return (
      BigInt(campaign.creatorCount) * BigInt(campaign.cashUnitPrice)
    ).toString();
  }

  /** DTO nhận tiền dạng number cho tiện client; cột là bigint nên lưu string. */
  // eslint-disable-next-line @typescript-eslint/require-await
  private async toColumnPatch(
    dto: UpdateCampaignDto,
  ): Promise<Partial<Campaign>> {
    const { cashUnitPrice, minCashUnitPrice, maxCashUnitPrice, ...rest } = dto;
    // DTO có sẵn mọi field = undefined (target ES2023): không lọc thì
    // { ...current, ...patch } đè giá trị thật và cash_budget bị tính thành null.
    const patch: Record<string, unknown> = definedOnly(rest);

    for (const key of [
      'creatorContentCategories',
      'creatorPlatforms',
      'creatorCities',
    ] as const) {
      if (patch[key] === null) patch[key] = [];
    }

    for (const [key, value] of Object.entries({
      cashUnitPrice,
      minCashUnitPrice,
      maxCashUnitPrice,
    })) {
      if (value !== undefined) {
        patch[key] = value === null ? null : String(value);
      }
    }

    return patch;
  }

  private async findByIdempotencyKey(
    brandId: string,
    key?: string,
  ): Promise<Campaign | null> {
    if (!key) {
      return null;
    }

    let campaignId: string | null;
    try {
      campaignId = await this.redis.get(
        redisKeys.campaignIdempotency(brandId, key),
      );
    } catch (error) {
      // Redis hỏng thì mất khả năng khử trùng, nhưng không được vì thế mà
      // không tạo được campaign.
      this.logger.warn(`đọc idempotency key hỏng: ${(error as Error).message}`);
      return null;
    }

    if (!campaignId) {
      return null;
    }

    // Vẫn ràng brandId: key nằm trong không gian của brand nhưng đọc campaign
    // thì không được tin mỗi id.
    return this.campaignRepository.findOne({
      where: { id: campaignId, brandId },
    });
  }

  async createCampaign(
    brandId: string,
    idempotencyKey?: string,
  ): Promise<Campaign> {
    const cached = await this.findByIdempotencyKey(brandId, idempotencyKey);
    if (cached) {
      return cached;
    }

    await this.assertUnderLimit(brandId);

    const campaign = await this.insertWithUniqueCode(brandId, idempotencyKey);
    await this.rememberIdempotencyKey(brandId, idempotencyKey, campaign.id);

    return campaign;
  }

  private async rememberIdempotencyKey(
    brandId: string,
    key: string | undefined,
    campaignId: string,
  ): Promise<void> {
    if (!key) {
      return;
    }

    try {
      await this.redis.set(
        redisKeys.campaignIdempotency(brandId, key),
        campaignId,
        { EX: CAMPAIGN_IDEMPOTENCY_TTL_SECONDS },
      );
    } catch (error) {
      this.logger.warn(`ghi idempotency key hỏng: ${(error as Error).message}`);
    }
  }

  // Hàng rào mềm: tạo đồng thời có thể vượt trần vài đơn vị rồi khoá cứng.
  private async assertUnderLimit(brandId: string): Promise<void> {
    const unfinished = await this.campaignRepository.count({
      where: { brandId, status: In(UNFINISHED_CAMPAIGN_STATUSES) },
    });

    if (unfinished >= MAX_UNFINISHED_CAMPAIGNS_PER_BRAND) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_LIMIT_REACHED,
        message:
          `${unfinished} unfinished campaigns already, limit is ` +
          `${MAX_UNFINISHED_CAMPAIGNS_PER_BRAND}; finish or cancel some first`,
      });
    }
  }

  private async insertWithUniqueCode(
    brandId: string,
    idempotencyKey?: string,
  ): Promise<Campaign> {
    for (let attempt = 1; attempt <= CAMPAIGN_CODE_MAX_ATTEMPTS; attempt++) {
      try {
        // Khai rõ conflict target
        const inserted = await this.campaignRepository
          .createQueryBuilder()
          .insert()
          .into(Campaign)
          .values({
            brandId,
            code: await this.generateCode(),
            idempotencyKey: idempotencyKey ?? null,
          })
          .orIgnore('("brand_id", "idempotency_key")')
          .returning('id')
          .execute();

        const id = (inserted.raw as { id?: string }[])[0]?.id;
        if (id) {
          return this.campaignRepository.findOneByOrFail({ id });
        }

        // 0 dòng = request song song vừa chiếm mất key, trả về bản của họ.
        // Key rỗng thì NULL không bao giờ đụng nhau, nhánh này không tới được.
        if (!idempotencyKey) {
          throw new ServiceUnavailableException('insert returned no row');
        }
        return this.campaignRepository.findOneByOrFail({
          brandId,
          idempotencyKey,
        });
      } catch (error) {
        if (uniqueViolationOf(error) !== 'UQ_campaigns_code') {
          throw error;
        }
        this.logger.warn(`mã campaign đụng nhau, thử lại lần ${attempt + 1}`);
      }
    }

    throw new ServiceUnavailableException('could not generate a campaign code');
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  private async generateCode(): Promise<string> {
    const bytes = randomBytes(CAMPAIGN_CODE_LENGTH);
    let code = '';
    for (const byte of bytes) {
      code += CAMPAIGN_CODE_ALPHABET[byte % CAMPAIGN_CODE_ALPHABET.length];
    }
    return `${CAMPAIGN_CODE_PREFIX}${code}`;
  }
}
