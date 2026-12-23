import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional, runOnTransactionCommit } from 'typeorm-transactional';
import {
  EAuditLogCategory,
  ELoginAction,
} from '../../common/enum/audit-log.enum';
import {
  ECampaignActorType,
  ECampaignStatus,
} from '../../common/enum/campaign.enum';
import {
  applyEqualityFilters,
  validateListQuery,
} from '../../common/util/list-query.util';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { EmailQueueService } from '../../infra/email/email-queue.service';
import { CampaignTransitionService } from '../brand/campaign-transition.service';
import { RUNNING_COLLABORATION_STATUSES } from '../brand/constants/campaign.constants';
import { CampaignTransitionResponseDto } from '../brand/dto/campaign-version.dto';
import { Campaign } from '../brand/entities/campaign.entity';
import { AuditLogService } from './audit-log.service';
import {
  AdminCampaignFilterDto,
  ResumeCampaignDto,
  SuspendCampaignDto,
} from './dto/admin-campaign.dto';

@Injectable()
export class AdminCampaignService {
  private readonly logger = new Logger(AdminCampaignService.name);

  constructor(
    @InjectRepository(Campaign)
    private readonly campaigns: Repository<Campaign>,
    private readonly transitions: CampaignTransitionService,
    private readonly audit: AuditLogService,
    private readonly emailQueue: EmailQueueService,
  ) {}

  async findAll(
    query: AdminCampaignFilterDto,
  ): Promise<PaginatedResult<Campaign>> {
    const filters = validateListQuery(AdminCampaignFilterDto, query);
    const qb = this.campaigns
      .createQueryBuilder('campaign')
      .leftJoin('campaign.brand', 'brand')
      .select([
        'campaign.id',
        'campaign.code',
        'campaign.title',
        'campaign.status',
        'campaign.version',
        'campaign.applicationDeadline',
        'campaign.suspendedAt',
        'campaign.suspendReasonCode',
        'campaign.suspendNote',
        'brand.accountId',
        'brand.brandName',
      ]);
    applyEqualityFilters(qb, 'campaign', {
      status: filters.status,
      code: filters.code,
    });
    qb.orderBy('campaign.id', 'DESC');
    return paginate(qb, filters);
  }

  @Transactional()
  async suspend(
    adminId: string,
    id: string,
    dto: SuspendCampaignDto,
  ): Promise<CampaignTransitionResponseDto> {
    const note = dto.note?.trim();
    const campaign = await this.transitions.apply({
      campaignId: id,
      expectedVersion: dto.expectedVersion,
      expectedStatus: ECampaignStatus.APPROVED,
      next: ECampaignStatus.SUSPENDED,
      actor: { type: ECampaignActorType.ADMIN, id: adminId },
      patch: {
        suspendedAt: () => 'now()',
        suspendReasonCode: dto.reasonCode,
        suspendNote: note ?? null,
      },
      reasonCode: dto.reasonCode,
      note,
    });
    return this.finish(adminId, campaign, {
      operation: 'suspend',
      reasonCode: dto.reasonCode,
      note,
      internalNote: dto.internalNote?.trim(),
    });
  }

  @Transactional()
  async resume(
    adminId: string,
    id: string,
    dto: ResumeCampaignDto,
  ): Promise<CampaignTransitionResponseDto> {
    // Chạy trước apply() vì cần suspended_at; apply() lỗi thì rollback cả hai.
    // Hạn đã qua trước lúc tạm dừng thì không lùi.
    await this.campaigns.query(
      `
      UPDATE "campaign_deliverables" d
         SET "content_submission_deadline" = ${this.extended('d."content_submission_deadline"')},
             "publish_deadline" = ${this.extended('d."publish_deadline"')},
             "updated_at" = now()
        FROM "campaigns" c
       WHERE c."id" = d."campaign_id" AND c."id" = $1 AND c."status" = $2
      `,
      [id, ECampaignStatus.SUSPENDED],
    );
    const campaign = await this.transitions.apply({
      campaignId: id,
      expectedVersion: dto.expectedVersion,
      expectedStatus: ECampaignStatus.SUSPENDED,
      next: ECampaignStatus.APPROVED,
      actor: { type: ECampaignActorType.ADMIN, id: adminId },
      patch: {
        applicationDeadline: () => this.extended('"application_deadline"'),
        suspendedAt: null,
        suspendReasonCode: null,
        suspendNote: null,
        suspensionRemindedAt: null,
      },
    });
    return this.finish(adminId, campaign, {
      operation: 'resume',
      internalNote: dto.internalNote?.trim(),
    });
  }

  private extended(column: string): string {
    return `CASE WHEN ${column} > "suspended_at" THEN ${column} + (now() - "suspended_at") ELSE ${column} END`;
  }

  private async finish(
    adminId: string,
    campaign: Campaign,
    metadata: Record<string, unknown>,
  ): Promise<CampaignTransitionResponseDto> {
    const { id, brandId, status, version } = campaign;
    await this.audit.writeRequired({
      category: EAuditLogCategory.AUDIT,
      action: ELoginAction.UPDATE,
      accountId: adminId,
      resourceType: 'campaign',
      resourceId: id,
      metadata: { ...metadata, campaignVersion: version },
    });
    const creators = await this.campaigns.query<{ creator_id: string }[]>(
      `SELECT DISTINCT "creator_id" FROM "collaborations"
        WHERE "campaign_id" = $1 AND "status" = ANY($2)`,
      [id, RUNNING_COLLABORATION_STATUSES],
    );
    const recipients = [brandId, ...creators.map((row) => row.creator_id)];
    // Sau commit: rollback thì không báo một lần tạm dừng không tồn tại.
    runOnTransactionCommit(() => {
      for (const accountId of recipients) {
        this.emailQueue
          .enqueueCampaignSuspension({
            campaignId: id,
            accountId,
            version,
            status: status as
              ECampaignStatus.SUSPENDED | ECampaignStatus.APPROVED,
          })
          .catch((error: unknown) =>
            this.logger.error(
              `enqueue suspension email failed for campaign ${id}, account ${accountId}`,
              error as Error,
            ),
          );
      }
    });
    return { id, status, version };
  }
}
