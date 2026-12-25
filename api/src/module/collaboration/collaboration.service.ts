import {
  validateListQuery,
  applyEqualityFilters,
  assertCreatedAtRange,
  applyCreatedAtRange,
} from '../../common/util/list-query.util';
import { isUUID } from 'class-validator';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { EscrowService } from '../payment/escrow.service';
import { BLOCKED_ACCOUNT_STATUSES } from '../../common/constants/account.constants';
import { ECollaborationStatus } from '../../common/enum/collaboration-status.enum';
import { ESortField, ESortOrder } from '../../common/enum/sort-fields.enum';
import { assertEnum } from '../../common/util/enum-assert.util';
import { toCents } from '../../common/util/money.util';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { AuthEntity } from '../auth/entities/auth.entity';
import { ERole } from '../../common/enum/roles.enum';
import {
  ALL_STATUSES,
  TRANSITION_ACTORS,
  OPEN_STATUSES,
  STATUS_LABEL,
  STATUS_TIMESTAMP,
  COLLABORATION_LIST_FIELDS,
} from './constants/collaboration.constants';
import { BrandProfileService } from '../brand/brand-profile.service';
import { CreatorProfileService } from '../creator/creator-profile.service';
import { CampaignService } from '../brand/campaign.service';
import { Campaign } from '../brand/entities/campaign.entity';
import { SocialAccount } from '../creator/entities/social-account.entity';
import { SystemConfigurationService } from '../system-configuration/system-configuration.service';
import { CAMPAIGN_STATUS_LABEL } from '../brand/constants/campaign.constants';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import {
  ECampaignStatus,
  EPricingModel,
} from '../../common/enum/campaign.enum';
import type { CampaignIssue } from '../brand/types/campaign.types';
import { CollaborationFilterDto } from './dto/collaboration-filter.dto';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../common/enum/admin-notification.enum';
import { notifyAdmins } from '../admin/util/admin-notification.util';
import { CreateCollaborationDto } from './dto/create-collaboration.dto';
import { assertSortField } from './util/collaboration.util';
import { Collaboration } from './entities/collaboration.entity';
import { CampaignApplication } from './entities/campaign-application.entity';
import {
  ECampaignApplicationRejectReason,
  ECampaignApplicationStatus,
} from '../../common/enum/campaign-application.enum';
import type { CollaborationActor } from './types/collaboration.types';
import { CollaborationListItem } from './types/collaboration.types';

@Injectable()
export class CollaborationService {
  constructor(
    @InjectRepository(Collaboration)
    private readonly collaborationRepository: Repository<Collaboration>,
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(SocialAccount)
    private readonly socialAccountRepository: Repository<SocialAccount>,
    private readonly campaignService: CampaignService,
    private readonly configService: SystemConfigurationService,
    private readonly brandProfileService: BrandProfileService,
    private readonly creatorProfileService: CreatorProfileService,
    private readonly escrowService: EscrowService,
    @InjectRepository(CampaignApplication)
    private readonly applicationRepository: Repository<CampaignApplication>,
  ) {}

  @Transactional()
  async create(
    brandId: string,
    dto: CreateCollaborationDto,
  ): Promise<Collaboration & { warnings: CampaignIssue[] }> {
    // 1. Brand phải có hồ sơ: FK trỏ brand_profiles chứ không phải accounts.
    const brand = await this.brandProfileService.findByAccountId(brandId);
    if (!brand) {
      throw new NotFoundException('brand profile not found');
    }

    const creator = await this.creatorProfileService.findByAccountId(
      dto.creatorId,
    );
    if (!creator) {
      throw new NotFoundException('creator profile not found');
    }

    if (brandId === dto.creatorId) {
      throw new BadRequestException(
        'Brand cannot collaborate with its own creator profile',
      );
    }

    // Đổi accounts.status, dòng creator_profiles vẫn còn.
    const creatorAccount = await this.authRepository.findOne({
      where: { id: dto.creatorId },
      select: { id: true, status: true },
    });
    if (
      creatorAccount &&
      BLOCKED_ACCOUNT_STATUSES.includes(creatorAccount.status)
    ) {
      throw new BadRequestException('creator account is not active');
    }

    // Campaign phải thuộc chính brand đang gọi, đã được duyệt, và giá phải khớp cam kết của nó.
    const campaign = await this.campaignRepository.findOne({
      where: { id: dto.campaignId, brandId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!campaign) {
      throw new NotFoundException('campaign does not exist');
    }
    this.assertCampaignApproved(campaign);
    this.assertBeforeDeadline(campaign);
    this.assertPriceMatchesCampaign(campaign, dto.agreedPrice);
    await this.assertSlotAvailable(campaign);
    const warnings = await this.creatorCriteriaWarnings(
      campaign,
      dto.creatorId,
    );

    // Kiểm tra sớm để trả lỗi rõ ràng; unique index mới là chốt chống race.
    const open = await this.collaborationRepository.findOne({
      where: {
        brandId,
        creatorId: dto.creatorId,
        campaignId: dto.campaignId,
        status: In(OPEN_STATUSES),
      },
      select: { id: true },
    });
    if (open) {
      throw new ConflictException(
        'an open collaboration with this creator already exists',
      );
    }
    // Creator đã ứng tuyển thì brand duyệt hồ sơ, không mời song song: hồ sơ sẽ kẹt rồi bị từ chối sai lý do.
    const application = await this.applicationRepository.findOne({
      where: {
        campaignId: dto.campaignId,
        creatorId: dto.creatorId,
        status: ECampaignApplicationStatus.PENDING,
      },
      select: { id: true },
    });
    if (application) {
      throw new ConflictException({
        businessCode: EBusinessCode.CREATOR_HAS_PENDING_APPLICATION,
        message:
          'creator has a pending application to this campaign, approve it instead',
        applicationId: application.id,
      });
    }

    // Numeric nhận number, đọc ra lại là chuỗi (D9) nên ép về String.
    const collaboration = this.collaborationRepository.create({
      brandId,
      creatorId: dto.creatorId,
      campaignId: dto.campaignId,
      status: ECollaborationStatus.PENDING,
      agreedPrice: String(dto.agreedPrice),
    });

    await this.escrowService.reserve(
      dto.campaignId,
      collaboration.agreedPrice!,
    );

    try {
      const saved = await this.collaborationRepository.save(collaboration);
      await this.rejectApplicationsIfFull(campaign);
      return { ...saved, warnings };
    } catch (error) {
      const constraint = uniqueViolationOf(error);
      if (
        constraint === 'UQ_collaborations_open_campaign' ||
        constraint === 'UQ_collaborations_open_direct'
      ) {
        throw new ConflictException(
          'an open collaboration with this creator already exists',
        );
      }
      throw error;
    }
  }

  /*Chỉ campaign ĐÃ DUYỆT mới gắn hợp tác được*/
  assertCampaignApproved(campaign: Campaign): void {
    if (campaign.status === ECampaignStatus.APPROVED) {
      return;
    }
    throw new UnprocessableEntityException({
      businessCode: EBusinessCode.CAMPAIGN_INVALID_TRANSITION,
      message: `campaign is ${CAMPAIGN_STATUS_LABEL[campaign.status]}, only approved campaigns accept collaborations`,
      status: campaign.status,
    });
  }

  private assertNotSuspended(campaign: Pick<Campaign, 'status'>): void {
    if (campaign.status !== ECampaignStatus.SUSPENDED) return;
    throw new UnprocessableEntityException({
      businessCode: EBusinessCode.CAMPAIGN_SUSPENDED,
      message:
        'campaign is suspended, its collaborations cannot change until it is resumed',
    });
  }

  async assertSlotAvailable(campaign: Campaign): Promise<void> {
    const free = await this.escrowService.freeCents(campaign.id);
    // Campaign duyệt trước khi có bảng ký quỹ: không có gì để giữ chỗ cho creator.
    if (free === null) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.ESCROW_INSUFFICIENT,
        message: 'campaign has no escrow, it cannot take creators',
      });
    }
    const reason = await this.fullReason(campaign, free);
    if (reason) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_FULL,
        message: reason,
      });
    }
  }

  // Vừa đủ suất thì từ chối mọi hồ sơ còn chờ.
  async rejectApplicationsIfFull(campaign: Campaign): Promise<void> {
    const free = await this.escrowService.freeCents(campaign.id);
    if (!(await this.fullReason(campaign, free))) return;
    await this.applicationRepository.update(
      { campaignId: campaign.id, status: ECampaignApplicationStatus.PENDING },
      {
        status: ECampaignApplicationStatus.REJECTED,
        rejectReason: ECampaignApplicationRejectReason.CAMPAIGN_FULL,
        decidedAt: new Date(),
      },
    );
  }

  // null = còn suất. Suất = collab không CANCELLED; hồ sơ ứng tuyển chưa duyệt không tính.
  private async fullReason(
    campaign: Campaign,
    free: bigint | null,
  ): Promise<string | null> {
    const taken = await this.collaborationRepository.count({
      where: {
        campaignId: campaign.id,
        status: Not(ECollaborationStatus.CANCELLED),
      },
    });
    if (campaign.creatorCount !== null && taken >= campaign.creatorCount) {
      return `campaign already has ${taken} of ${campaign.creatorCount} creators`;
    }
    // Thiếu ký quỹ không tính là đủ người: assertSlotAvailable chặn riêng bằng 8200.
    if (
      free !== null &&
      campaign.cashUnitPrice !== null &&
      free < toCents(campaign.cashUnitPrice)
    ) {
      return 'campaign escrow has no free budget for another creator';
    }
    return null;
  }

  // Quá hạn thì job sẽ đóng ký quỹ.
  assertBeforeDeadline(campaign: Campaign): void {
    if (
      campaign.applicationDeadline &&
      campaign.applicationDeadline.getTime() <= Date.now()
    ) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_DEADLINE_PASSED,
        message: 'campaign application deadline has passed',
      });
    }
  }

  private assertPriceMatchesCampaign(
    campaign: Campaign,
    agreedPrice: number,
  ): void {
    const price = BigInt(agreedPrice);

    if (campaign.pricingModel === EPricingModel.FIXED) {
      const unit = campaign.cashUnitPrice;
      if (unit !== null && price !== BigInt(unit)) {
        throw new UnprocessableEntityException({
          businessCode: EBusinessCode.CAMPAIGN_BUDGET_MISMATCH,
          message: `campaign pricing is fixed at ${unit}, agreedPrice must match`,
        });
      }
      return;
    }

    const min = campaign.minCashUnitPrice;
    const max = campaign.maxCashUnitPrice;
    if (
      (min !== null && price < BigInt(min)) ||
      (max !== null && price > BigInt(max))
    ) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_PRICE_RANGE_INVALID,
        message: `agreedPrice must be within [${min ?? '-'}, ${max ?? '-'}]`,
      });
    }
  }

  async creatorCriteriaWarnings(
    campaign: Campaign,
    creatorId: string,
  ): Promise<CampaignIssue[]> {
    const wanted = campaign.creatorPlatforms ?? [];
    const minFollowers = campaign.creatorMinFollowers;
    const minEngagement = campaign.creatorMinEngagementRate;
    if (!wanted.length && minFollowers === null && minEngagement === null) {
      return [];
    }

    const accounts = await this.socialAccountRepository.find({
      where: { creatorProfileId: creatorId, isActive: true },
      select: {
        platform: true,
        followerCount: true,
        engagementRate: true,
      },
    });

    const warnings: CampaignIssue[] = [];
    const owned = new Set(accounts.map((a) => a.platform));
    const missing = wanted.filter((p) => !owned.has(p));
    if (missing.length) {
      warnings.push({
        code: EBusinessCode[EBusinessCode.CAMPAIGN_PLATFORM_MISMATCH],
        fieldPath: 'creatorId',
        message: `creator has no active account on ${missing.join(', ')}`,
        metadata: { missing },
      });
    }

    // So trên: campaign yêu cầu một kênh đạt ngưỡng, không phải cộng dồn mọi kênh.
    if (minFollowers !== null) {
      const best = accounts.reduce(
        (max, a) =>
          BigInt(a.followerCount) > max ? BigInt(a.followerCount) : max,
        0n,
      );
      if (best < BigInt(minFollowers)) {
        warnings.push({
          code: 'minFollowers',
          fieldPath: 'creatorId',
          message: `creator's best channel has ${best} followers, campaign asks for ${minFollowers}`,
        });
      }
    }

    if (minEngagement !== null) {
      const best = accounts.reduce(
        (max, a) => Math.max(max, Number(a.engagementRate ?? 0)),
        0,
      );
      if (best < Number(minEngagement)) {
        warnings.push({
          code: 'minEngagementRate',
          fieldPath: 'creatorId',
          message: `creator's best engagement rate is ${best}, campaign asks for ${minEngagement}`,
        });
      }
    }

    return warnings;
  }

  async findAll(
    actor: CollaborationActor,
    query: CollaborationFilterDto,
  ): Promise<PaginatedResult<CollaborationListItem>> {
    query = validateListQuery(CollaborationFilterDto, query);
    assertCreatedAtRange(query);
    if (
      !actor ||
      !isUUID(actor.id) ||
      ![ERole.BRAND, ERole.CREATOR, ERole.ADMIN].includes(actor.role)
    ) {
      throw new BadRequestException('invalid collaboration actor');
    }
    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new BadRequestException('minPrice must not exceed maxPrice');
    }
    const sortBy =
      query.sortBy === undefined
        ? ESortField.CREATED_AT
        : assertSortField(query.sortBy);
    const sortOrder =
      query.sortOrder === undefined
        ? ESortOrder.DESC
        : assertEnum(ESortOrder, query.sortOrder, 'sortOrder');

    const qb = this.collaborationRepository
      .createQueryBuilder('collaboration')
      .select(COLLABORATION_LIST_FIELDS.map((f) => `collaboration.${f}`));

    // Admin xem toàn bộ; brand/creator chỉ thấy hợp tác của mình.
    if (actor.role !== ERole.ADMIN) {
      const scopeColumn =
        actor.role === ERole.CREATOR ? 'creatorId' : 'brandId';
      qb.where(`collaboration.${scopeColumn} = :actorId`, {
        actorId: actor.id,
      });
    }

    applyEqualityFilters(qb, 'collaboration', {
      status: query.status,
      brandId: query.brandId,
      creatorId: query.creatorId,
      campaignId: query.campaignId,
    });

    applyCreatedAtRange(qb, 'collaboration', query);

    // So sánh ở SQL để numeric không phải đi vòng qua float của JS.
    const priceBounds = { minPrice: '>=', maxPrice: '<=' } as const;
    for (const [field, operator] of Object.entries(priceBounds)) {
      const value = query[field as keyof typeof priceBounds];
      if (value !== undefined) {
        qb.andWhere(`collaboration.agreedPrice ${operator} :${field}`, {
          [field]: value,
        });
      }
    }

    qb.orderBy(`collaboration.${sortBy}`, sortOrder);
    // khoá thứ tự bằng id để phân trang ổn định khi trùng giá trị sort
    qb.addOrderBy('collaboration.id', ESortOrder.ASC);

    return paginate(qb, query);
  }

  @Transactional()
  async updateStatus(
    actor: CollaborationActor,
    id: string,
    next: ECollaborationStatus,
    note?: string,
  ): Promise<Collaboration> {
    const found = await this.collaborationRepository.findOneBy({ id });
    // Không phải bên nào của hợp tác này thì trả 404 chứ không 403: 403 xác
    // nhận hợp tác có tồn tại, đủ để dò UUID.
    if (!found || !this.canSee(actor, found)) {
      throw new NotFoundException('collaboration not found');
    }

    const campaign = found.campaignId
      ? await this.campaignRepository.findOneOrFail({
          where: { id: found.campaignId },
          lock: { mode: 'pessimistic_read' },
        })
      : null;
    // Đọc lại sau khi khoá
    const collab = await this.collaborationRepository.findOneOrFail({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (collab.status !== found.status) {
      throw new ConflictException(
        'collaboration was changed by someone else, reload and try again',
      );
    }

    this.assertTransition(collab.status, next, actor.role);

    if (next === ECollaborationStatus.DISPUTED && !note?.trim()) {
      throw new BadRequestException('reason is required to open a dispute');
    }

    if (
      collab.completedAt !== null &&
      next !== ECollaborationStatus.COMPLETED
    ) {
      throw new UnprocessableEntityException(
        'collaboration was already paid out, it can only be completed',
      );
    }

    if (next === ECollaborationStatus.ACTIVE && collab.proposedPrice !== null) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.COLLABORATION_PRICE_PROPOSAL_OPEN,
        message: `a price of ${collab.proposedPrice} is still proposed, accept or withdraw it first`,
      });
    }

    if (campaign) {
      this.assertNotSuspended(campaign);
      // Nhận lời mời: campaign phải còn sống. Chỉ cạnh PENDING → ACTIVE; SUBMITTED
      // → ACTIVE là trả bài cho việc đang dở, quá hạn vẫn phải làm tiếp được.
      if (
        collab.status === ECollaborationStatus.PENDING &&
        next === ECollaborationStatus.ACTIVE
      ) {
        this.assertCampaignApproved(campaign);
        this.assertBeforeDeadline(campaign);
      }
    }

    const patch: Partial<Collaboration> = { status: next };
    // Chỉ ghi lần đầu vào trạng thái đó: quay lại qua ngả DISPUTED hay bị trả
    // bài không được ghi đè mốc thật.
    const field = STATUS_TIMESTAMP[next];
    if (field && collab[field] === null) {
      patch[field] = new Date();
    }
    if (next === ECollaborationStatus.DISPUTED) {
      Object.assign(patch, {
        disputeReason: note,
        disputedBy: actor.id,
        disputedAt: new Date(),
        resolutionNote: null,
        resolvedAt: null,
      });
    } else if (collab.status === ECollaborationStatus.DISPUTED) {
      Object.assign(patch, { resolutionNote: note, resolvedAt: new Date() });
    }

    await this.collaborationRepository.update(id, patch);

    if (next === ECollaborationStatus.DISPUTED) {
      await notifyAdmins(this.collaborationRepository, [
        {
          type: EAdminNotificationType.COLLABORATION_DISPUTED,
          resourceType: EAdminNotificationResource.COLLABORATION,
          resourceId: id,
          payload: {
            disputeReason: note,
            disputedByRole: actor.role,
            brandId: collab.brandId,
            creatorId: collab.creatorId,
          },
        },
      ]);
    } else if (next === ECollaborationStatus.COMPLETED) {
      await this.escrowService.payout(collab);
    } else if (next === ECollaborationStatus.CANCELLED) {
      await this.escrowService.unreserve(collab);
    }

    return this.collaborationRepository.findOneByOrFail({ id });
  }

  async findById(id: string): Promise<Collaboration> {
    const collab = await this.collaborationRepository.findOneBy({ id });
    if (!collab) throw new NotFoundException('collaboration not found');
    return collab;
  }

  // Thương lượng chỉ khi còn PENDING.
  async proposePrice(
    actor: CollaborationActor,
    id: string,
    price: number,
  ): Promise<Collaboration> {
    const collab = await this.findPendingFor(actor, id);
    const campaign = await this.campaignRepository.findOneByOrFail({
      id: collab.campaignId!,
    });
    const floor = campaign.cashUnitPrice;
    if (floor !== null && BigInt(price) < BigInt(floor)) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_BUDGET_MISMATCH,
        message: `proposed price must not be lower than the campaign price of ${floor}`,
      });
    }

    const result = await this.collaborationRepository.update(
      { id, status: ECollaborationStatus.PENDING },
      { proposedPrice: String(price), proposedBy: this.partyOf(actor) },
    );
    if (result.affected === 0) {
      throw new ConflictException(
        'collaboration was changed by someone else, reload and try again',
      );
    }
    return this.collaborationRepository.findOneByOrFail({ id });
  }

  // Bên còn lại chấp nhận: giá chốt có hiệu lực, chênh lệch đi qua ký quỹ.
  @Transactional()
  async acceptPrice(
    actor: CollaborationActor,
    id: string,
    expectedPrice: number,
  ): Promise<Collaboration> {
    const collab = await this.findPendingFor(actor, id, true);
    if (collab.proposedPrice === null) {
      throw new UnprocessableEntityException('there is no price to accept');
    }
    if (collab.proposedBy === this.partyOf(actor)) {
      throw new UnprocessableEntityException(
        'the other party must accept your proposal',
      );
    }
    // Bên kia có thể đã đổi giá sau khi màn hình này tải.
    if (BigInt(collab.proposedPrice) !== BigInt(expectedPrice)) {
      throw new ConflictException({
        businessCode: EBusinessCode.COLLABORATION_PRICE_CHANGED,
        message: `the proposed price is now ${collab.proposedPrice}, review it before accepting`,
        proposedPrice: collab.proposedPrice,
      });
    }

    const delta = BigInt(collab.proposedPrice) - BigInt(collab.agreedPrice!);
    await this.escrowService.adjust(collab, delta);
    await this.collaborationRepository.update(id, {
      agreedPrice: collab.proposedPrice,
      proposedPrice: null,
      proposedBy: null,
    });
    return this.collaborationRepository.findOneByOrFail({ id });
  }

  // Người đề xuất rút lại, hoặc bên kia từ chối: giá cũ giữ nguyên.
  async withdrawPrice(
    actor: CollaborationActor,
    id: string,
  ): Promise<Collaboration> {
    await this.findPendingFor(actor, id);
    await this.collaborationRepository.update(
      { id, status: ECollaborationStatus.PENDING },
      { proposedPrice: null, proposedBy: null },
    );
    return this.collaborationRepository.findOneByOrFail({ id });
  }

  // lock = true khoá dòng tới hết transaction: hai lần chấp nhận song song không trừ ví hai lần.
  private async findPendingFor(
    actor: CollaborationActor,
    id: string,
    lock = false,
  ): Promise<Collaboration> {
    const collab = await this.collaborationRepository.findOne({
      where: { id },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (
      !collab ||
      (collab.brandId !== actor.id && collab.creatorId !== actor.id)
    ) {
      throw new NotFoundException('collaboration not found');
    }
    if (collab.status !== ECollaborationStatus.PENDING) {
      throw new UnprocessableEntityException(
        `price can only be negotiated while the collaboration is ${STATUS_LABEL[ECollaborationStatus.PENDING]}`,
      );
    }
    if (collab.campaignId) {
      this.assertNotSuspended(
        await this.campaignRepository.findOneOrFail({
          where: { id: collab.campaignId },
          select: { id: true, status: true },
        }),
      );
    }
    return collab;
  }

  private partyOf(actor: CollaborationActor): ERole.BRAND | ERole.CREATOR {
    return actor.role === ERole.BRAND ? ERole.BRAND : ERole.CREATOR;
  }

  /** Admin xem được tất cả; hai bên còn lại chỉ xem hợp tác của mình. */
  private canSee(actor: CollaborationActor, collab: Collaboration): boolean {
    return (
      actor.role === ERole.ADMIN ||
      collab.brandId === actor.id ||
      collab.creatorId === actor.id
    );
  }

  /** Lỗi dùng tên trạng thái chứ không phải số, để FE hiện thẳng cho người dùng. */
  private assertTransition(
    current: ECollaborationStatus,
    next: ECollaborationStatus,
    role: ERole,
  ): void {
    const transitions = TRANSITION_ACTORS[current];
    const actors = transitions[next];
    const from = STATUS_LABEL[current];
    const to = STATUS_LABEL[next];

    if (!actors) {
      const allowed = ALL_STATUSES.filter((status) => transitions[status]).map(
        (status) => STATUS_LABEL[status],
      );
      throw new BadRequestException(
        allowed.length === 0
          ? `${from} is a final status and cannot be changed`
          : `cannot change status from ${from} to ${to}; allowed: ${allowed.join(', ')}`,
      );
    }

    if (!actors.includes(role)) {
      throw new ForbiddenException(
        `only ${actors.join(' or ')} can change status from ${from} to ${to}`,
      );
    }
  }

  async countSuccessfulCreators(brandId: string): Promise<number> {
    const result = await this.collaborationRepository
      .createQueryBuilder('collaboration')
      .select(
        'COUNT(DISTINCT collaboration.creatorId)',
        'successfulCreatorCount',
      )
      .where('collaboration.brandId = :brandId', { brandId })
      .andWhere('collaboration.status = :status', {
        status: ECollaborationStatus.COMPLETED,
      })
      .getRawOne<{ successfulCreatorCount: string }>();

    // COUNT trả bigint nên driver pg cho ra chuỗi; không ép kiểu thì "2" lọt ra API.
    return Number(result?.successfulCreatorCount ?? 0);
  }

  /** Số LƯỢT hoàn thành. Khác countSuccessfulCreators: cùng creator tính nhiều lần. */
  async countSuccessfulByBrand(brandId: string): Promise<number> {
    return this.collaborationRepository.count({
      where: {
        brandId,
        status: ECollaborationStatus.COMPLETED,
      },
    });
  }
}
