import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { BLOCKED_ACCOUNT_STATUSES } from '../../common/constants/account.constants';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import {
  ECampaignApplicationRejectReason,
  ECampaignApplicationStatus,
} from '../../common/enum/campaign-application.enum';
import {
  ECampaignAssetKind,
  ECampaignStatus,
} from '../../common/enum/campaign.enum';
import { StorageService } from '../../infra/storage/storage.service';
import { CampaignAsset } from '../brand/entities/campaign-asset.entity';
import { ECollaborationStatus } from '../../common/enum/collaboration-status.enum';
import { PaginationDto } from '../../common/dto/pagination.dto';
import {
  applyEqualityFilters,
  validateListQuery,
} from '../../common/util/list-query.util';
import { toCents } from '../../common/util/money.util';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { AuthEntity } from '../auth/entities/auth.entity';
import { Campaign } from '../brand/entities/campaign.entity';
import { CampaignDeliverable } from '../brand/entities/campaign-deliverable.entity';
import { CreatorProfileService } from '../creator/creator-profile.service';
import { EscrowService } from '../payment/escrow.service';
import { CollaborationService } from './collaboration.service';
import {
  APPLICATION_LIST_FIELDS,
  APPLICATION_STATUS_LABEL,
  OPEN_CAMPAIGN_ASSET_FIELDS,
  OPEN_CAMPAIGN_DETAIL_FIELDS,
  OPEN_CAMPAIGN_LIST_FIELDS,
  REAPPLY_COOLDOWN_HOURS,
} from './constants/campaign-application.constants';
import { OPEN_STATUSES } from './constants/collaboration.constants';
import { ApplyCampaignDto } from './dto/apply-campaign.dto';
import { CampaignApplicationFilterDto } from './dto/campaign-application-filter.dto';
import { CampaignApplication } from './entities/campaign-application.entity';
import { Collaboration } from './entities/collaboration.entity';
import type {
  CampaignApplicationItem,
  CampaignSlots,
  OpenCampaignAssetItem,
  OpenCampaignDetail,
  OpenCampaignItem,
} from './types/campaign-application.types';

@Injectable()
export class CampaignApplicationService {
  constructor(
    @InjectRepository(CampaignApplication)
    private readonly applicationRepository: Repository<CampaignApplication>,
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(CampaignDeliverable)
    private readonly deliverableRepository: Repository<CampaignDeliverable>,
    @InjectRepository(Collaboration)
    private readonly collaborationRepository: Repository<Collaboration>,
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly creatorProfileService: CreatorProfileService,
    private readonly collaborationService: CollaborationService,
    private readonly escrowService: EscrowService,
    @InjectRepository(CampaignAsset)
    private readonly assetRepository: Repository<CampaignAsset>,
    private readonly storage: StorageService,
  ) {}

  // Chỉ campaign đang mở tuyển, sắp hết hạn trước.
  async findOpenCampaigns(
    query: PaginationDto,
  ): Promise<PaginatedResult<OpenCampaignItem>> {
    query = validateListQuery(PaginationDto, query);
    const qb = this.campaignRepository
      .createQueryBuilder('campaign')
      .leftJoin('campaign.brand', 'brand')
      .select([
        ...OPEN_CAMPAIGN_LIST_FIELDS.map((f) => `campaign.${f}`),
        'brand.accountId',
        'brand.brandName',
      ])
      .where('campaign.status = :approved', {
        approved: ECampaignStatus.APPROVED,
      })
      .andWhere('campaign.recruitingStartAt <= now()')
      .andWhere('campaign.applicationDeadline > now()')
      .orderBy('campaign.applicationDeadline', 'ASC')
      .addOrderBy('campaign.id', 'ASC');

    const page = await paginate(qb, query);
    const [slots, covers] = await Promise.all([
      this.slotsOf(page.data),
      this.coverImagesOf(page.data.map((c) => c.id)),
    ]);
    return {
      ...page,
      data: page.data.map(({ brand, ...campaign }) => ({
        ...campaign,
        brandName: brand?.brandName ?? null,
        coverImageId: covers.get(campaign.id) ?? null,
        slots: slots.get(campaign.id)!,
      })),
    };
  }

  // Xem được mọi campaign APPROVED (kể cả đã đóng tuyển) để creator theo dõi hồ sơ của mình.
  async findOpenCampaign(
    creatorId: string,
    id: string,
  ): Promise<OpenCampaignDetail> {
    const found = await this.campaignRepository
      .createQueryBuilder('campaign')
      .leftJoin('campaign.brand', 'brand')
      .select([
        ...OPEN_CAMPAIGN_DETAIL_FIELDS.map((f) => `campaign.${f}`),
        'brand.accountId',
        'brand.brandName',
      ])
      .where('campaign.id = :id AND campaign.status = :approved', {
        id,
        approved: ECampaignStatus.APPROVED,
      })
      .getOne();
    if (!found) {
      throw new NotFoundException('campaign does not exist');
    }

    const [deliverables, productImages, referenceFiles, slots, myApplication] =
      await Promise.all([
        this.deliverableRepository.find({
          where: { campaignId: id },
          order: { position: 'ASC' },
        }),
        this.assetsOf(id, ECampaignAssetKind.PRODUCT_IMAGE),
        this.assetsOf(id, ECampaignAssetKind.REFERENCE_FILE),
        this.slotsOf([found]),
        this.applicationRepository
          .createQueryBuilder('application')
          .select(APPLICATION_LIST_FIELDS.map((f) => `application.${f}`))
          .where('application.campaignId = :id', { id })
          .andWhere('application.creatorId = :creatorId', { creatorId })
          .orderBy('application.createdAt', 'DESC')
          .getOne(),
      ]);
    const { brand, ...campaign } = found;
    return {
      campaign: { ...campaign, brandName: brand?.brandName ?? null },
      deliverables,
      slots: slots.get(id)!,
      productImages,
      referenceFiles,
      myApplication,
    };
  }

  async readAsset(
    campaignId: string,
    assetId: string,
    kind: ECampaignAssetKind,
  ) {
    const approved = await this.campaignRepository.existsBy({
      id: campaignId,
      status: ECampaignStatus.APPROVED,
    });
    const asset = approved
      ? await this.assetRepository.findOneBy({ id: assetId, campaignId, kind })
      : null;
    if (!asset) throw new NotFoundException('campaign asset does not exist');
    return {
      asset,
      streamResult: await this.storage.getStream(asset.storageKey),
    };
  }

  @Transactional()
  async apply(
    creatorId: string,
    campaignId: string,
    dto: ApplyCampaignDto,
  ): Promise<CampaignApplication> {
    const creator = await this.creatorProfileService.findByAccountId(creatorId);
    if (!creator) {
      throw new NotFoundException('creator profile not found');
    }

    const campaign = await this.campaignRepository.findOne({
      where: { id: campaignId, status: ECampaignStatus.APPROVED },
      lock: { mode: 'pessimistic_write' },
    });
    if (!campaign) {
      throw new NotFoundException('campaign does not exist');
    }
    // Account đổi qua lại brand/creator được (PATCH auth/me): chặn tự ứng tuyển.
    if (campaign.brandId === creatorId) {
      throw new BadRequestException('you cannot apply to your own campaign');
    }
    if (campaign.recruitingStartAt && campaign.recruitingStartAt > new Date()) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_RECRUITING_NOT_STARTED,
        message: 'campaign is not accepting applications yet',
        recruitingStartAt: campaign.recruitingStartAt,
      });
    }
    this.collaborationService.assertBeforeDeadline(campaign);
    await this.assertReapplyCooldown(campaignId, creatorId);
    await this.collaborationService.assertSlotAvailable(campaign);

    const issues = await this.collaborationService.creatorCriteriaWarnings(
      campaign,
      creatorId,
    );
    if (issues.length) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CREATOR_CRITERIA_NOT_MET,
        message: 'you do not meet the criteria of this campaign',
        errors: issues,
      });
    }
    await this.assertNoOpenCollaboration(campaign, creatorId);

    // Brand có thể đã sửa giá và được duyệt lại sau khi màn hình này tải.
    if (Number(campaign.cashUnitPrice) !== dto.expectedCashUnitPrice) {
      throw new ConflictException({
        businessCode: EBusinessCode.CAMPAIGN_PRICE_CHANGED,
        message: 'the campaign price has changed, review it before applying',
        cashUnitPrice: campaign.cashUnitPrice,
      });
    }

    try {
      return await this.applicationRepository.save(
        this.applicationRepository.create({
          campaignId,
          creatorId,
          message: dto.message ?? null,
        }),
      );
    } catch (error) {
      if (uniqueViolationOf(error) === 'UQ_campaign_applications_pending') {
        throw new ConflictException(
          'you already have a pending application for this campaign',
        );
      }
      throw error;
    }
  }

  private async assertReapplyCooldown(
    campaignId: string,
    creatorId: string,
  ): Promise<void> {
    const rejected = await this.applicationRepository.findOne({
      where: {
        campaignId,
        creatorId,
        status: ECampaignApplicationStatus.REJECTED,
        rejectReason: ECampaignApplicationRejectReason.BY_BRAND,
      },
      order: { decidedAt: 'DESC' },
      select: { decidedAt: true },
    });
    if (!rejected?.decidedAt) return;
    const retryAt = new Date(
      rejected.decidedAt.getTime() + REAPPLY_COOLDOWN_HOURS * 3_600_000,
    );
    if (retryAt > new Date()) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_REAPPLY_COOLDOWN,
        message: `the brand rejected your application, you can apply again after ${retryAt.toISOString()}`,
        retryAt,
      });
    }
  }

  async withdraw(creatorId: string, id: string): Promise<CampaignApplication> {
    const result = await this.applicationRepository.update(
      { id, creatorId, status: ECampaignApplicationStatus.PENDING },
      { status: ECampaignApplicationStatus.WITHDRAWN, decidedAt: new Date() },
    );
    if (!result.affected) {
      throw await this.notPendingError(id, { creatorId });
    }
    return this.applicationRepository.findOneByOrFail({ id });
  }

  async findMine(
    creatorId: string,
    query: CampaignApplicationFilterDto,
  ): Promise<PaginatedResult<CampaignApplicationItem>> {
    query = validateListQuery(CampaignApplicationFilterDto, query);
    const qb = this.applicationRepository
      .createQueryBuilder('application')
      .select(APPLICATION_LIST_FIELDS.map((f) => `application.${f}`))
      .where('application.creatorId = :creatorId', { creatorId });
    applyEqualityFilters(qb, 'application', { status: query.status });
    qb.orderBy('application.createdAt', 'DESC').addOrderBy(
      'application.id',
      'ASC',
    );
    return paginate(qb, query);
  }

  async findForCampaign(
    brandId: string,
    campaignId: string,
    query: CampaignApplicationFilterDto,
  ): Promise<PaginatedResult<CampaignApplicationItem>> {
    query = validateListQuery(CampaignApplicationFilterDto, query);
    if (
      !(await this.campaignRepository.existsBy({ id: campaignId, brandId }))
    ) {
      throw new NotFoundException('campaign does not exist');
    }
    const qb = this.applicationRepository
      .createQueryBuilder('application')
      .select(APPLICATION_LIST_FIELDS.map((f) => `application.${f}`))
      .where('application.campaignId = :campaignId', { campaignId });
    applyEqualityFilters(qb, 'application', { status: query.status });
    // Hàng chờ: nộp trước xét trước.
    qb.orderBy('application.createdAt', 'ASC').addOrderBy(
      'application.id',
      'ASC',
    );
    return paginate(qb, query);
  }

  // Duyệt = tạo collab ACTIVE giá cash_unit_price, giữ chỗ ký quỹ, chiếm suất.
  @Transactional()
  async approve(brandId: string, id: string): Promise<Collaboration> {
    const found = await this.applicationRepository.findOne({
      where: { id },
      select: { id: true, campaignId: true },
    });
    // Khoá campaign trước như đường mời thẳng: duyệt/mời song song xếp hàng ở đây.
    const campaign =
      found &&
      (await this.campaignRepository.findOne({
        where: { id: found.campaignId, brandId },
        lock: { mode: 'pessimistic_write' },
      }));
    if (!campaign) {
      throw new NotFoundException('application not found');
    }
    const application = await this.applicationRepository.findOneOrFail({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (application.status !== ECampaignApplicationStatus.PENDING) {
      throw this.statusConflict(application.status);
    }

    this.collaborationService.assertCampaignApproved(campaign);
    this.collaborationService.assertBeforeDeadline(campaign);
    await this.collaborationService.assertSlotAvailable(campaign);
    // Hồ sơ nộp trước khi có chặn ở apply; không chặn thì CHECK distinct_parties ném 500.
    if (application.creatorId === brandId) {
      throw new BadRequestException(
        'brand cannot collaborate with its own creator profile',
      );
    }
    await this.assertCreatorActive(application.creatorId);
    await this.assertNoOpenCollaboration(campaign, application.creatorId);

    const collaboration = this.collaborationRepository.create({
      brandId,
      creatorId: application.creatorId,
      campaignId: campaign.id,
      status: ECollaborationStatus.ACTIVE,
      agreedPrice: campaign.cashUnitPrice,
      startedAt: new Date(),
    });
    await this.escrowService.reserve(campaign.id, collaboration.agreedPrice!);
    const saved = await this.collaborationRepository.save(collaboration);

    await this.applicationRepository.update(
      { id },
      {
        status: ECampaignApplicationStatus.APPROVED,
        collaborationId: saved.id,
        decidedAt: new Date(),
      },
    );
    await this.collaborationService.rejectApplicationsIfFull(campaign);
    return saved;
  }

  async reject(
    brandId: string,
    id: string,
    rejectNote?: string,
  ): Promise<CampaignApplication> {
    const result = await this.applicationRepository
      .createQueryBuilder()
      .update(CampaignApplication)
      .set({
        status: ECampaignApplicationStatus.REJECTED,
        rejectReason: ECampaignApplicationRejectReason.BY_BRAND,
        rejectNote: rejectNote?.trim() || null,
        decidedAt: () => 'now()',
      })
      .where('id = :id AND status = :pending', {
        id,
        pending: ECampaignApplicationStatus.PENDING,
      })
      .andWhere(
        'campaign_id IN (SELECT "id" FROM "campaigns" WHERE "brand_id" = :brandId)',
        { brandId },
      )
      .execute();
    if (!result.affected) {
      throw await this.notPendingError(id, { brandId });
    }
    return this.applicationRepository.findOneByOrFail({ id });
  }

  private assetsOf(
    campaignId: string,
    kind: ECampaignAssetKind,
  ): Promise<OpenCampaignAssetItem[]> {
    return this.assetRepository.find({
      where: { campaignId, kind },
      select: Object.fromEntries(
        OPEN_CAMPAIGN_ASSET_FIELDS.map((field) => [field, true]),
      ),
      order: { position: 'ASC' },
    });
  }

  private async coverImagesOf(
    campaignIds: string[],
  ): Promise<Map<string, string>> {
    if (!campaignIds.length) return new Map();
    const covers = await this.assetRepository
      .createQueryBuilder('asset')
      .distinctOn(['asset.campaignId'])
      .select(['asset.id', 'asset.campaignId'])
      .where({
        campaignId: In(campaignIds),
        kind: ECampaignAssetKind.PRODUCT_IMAGE,
      })
      .orderBy('asset.campaignId')
      .addOrderBy('asset.position')
      .getMany();
    return new Map(covers.map((asset) => [asset.campaignId, asset.id]));
  }

  // remaining = min(suất theo creator_count, suất ký quỹ trống còn trả được).
  private async slotsOf(
    campaigns: Pick<Campaign, 'id' | 'creatorCount' | 'cashUnitPrice'>[],
  ): Promise<Map<string, CampaignSlots>> {
    if (!campaigns.length) return new Map();
    const rows = await this.campaignRepository.query<
      { id: string; taken: number; free: string | null }[]
    >(
      `
      SELECT c."id",
             (SELECT count(*)::int FROM "collaborations" k
               WHERE k."campaign_id" = c."id" AND k."status" <> $1) AS "taken",
             (e."held_amount" - e."reserved_amount")::text AS "free"
        FROM "campaigns" c
        LEFT JOIN "campaign_escrows" e ON e."campaign_id" = c."id"
       WHERE c."id" = ANY($2)
      `,
      [ECollaborationStatus.CANCELLED, campaigns.map((c) => c.id)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));

    return new Map(
      campaigns.map((c) => {
        const total = c.creatorCount ?? 0;
        const row = byId.get(c.id);
        const taken = row?.taken ?? 0;
        let remaining = Math.max(0, total - taken);
        // Không có ký quỹ thì không giữ chỗ được ai: báo hết suất để FE chặn nộp hồ sơ.
        if (row?.free == null) {
          remaining = 0;
        } else if (c.cashUnitPrice) {
          const affordable = toCents(row.free) / toCents(c.cashUnitPrice);
          remaining = Math.min(remaining, Number(affordable));
        }
        return [c.id, { total, taken, remaining }];
      }),
    );
  }

  private async assertNoOpenCollaboration(
    campaign: Campaign,
    creatorId: string,
  ): Promise<void> {
    const open = await this.collaborationRepository.existsBy({
      campaignId: campaign.id,
      creatorId,
      status: In(OPEN_STATUSES),
    });
    if (open) {
      throw new ConflictException(
        'creator already has an open collaboration in this campaign',
      );
    }
  }

  // Creator có thể bị khoá sau khi nộp hồ sơ.
  private async assertCreatorActive(creatorId: string): Promise<void> {
    const account = await this.authRepository.findOne({
      where: { id: creatorId },
      select: { id: true, status: true },
    });
    if (account && BLOCKED_ACCOUNT_STATUSES.includes(account.status)) {
      throw new BadRequestException('creator account is not active');
    }
  }

  private statusConflict(status: ECampaignApplicationStatus): Error {
    return new ConflictException(
      `application is ${APPLICATION_STATUS_LABEL[status]}, only pending applications can change`,
    );
  }

  // 404 khi không phải của người gọi (không lộ id), 409 khi đã qua PENDING.
  private async notPendingError(
    id: string,
    scope: { creatorId: string } | { brandId: string },
  ): Promise<Error> {
    const qb = this.applicationRepository
      .createQueryBuilder('application')
      .innerJoin('application.campaign', 'campaign')
      .select(['application.id', 'application.status'])
      .where('application.id = :id', { id });
    if ('creatorId' in scope) {
      qb.andWhere('application.creatorId = :creatorId', scope);
    } else {
      qb.andWhere('campaign.brandId = :brandId', scope);
    }
    const application = await qb.getOne();
    return application
      ? this.statusConflict(application.status)
      : new NotFoundException('application not found');
  }
}
