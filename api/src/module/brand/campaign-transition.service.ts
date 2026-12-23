import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import {
  ECampaignActorType,
  ECampaignStatus,
  EReviewSubmissionStatus,
} from '../../common/enum/campaign.enum';
import {
  ALL_CAMPAIGN_STATUSES,
  CAMPAIGN_REASON_CORE_REVISION,
  CAMPAIGN_REASON_RECRUITMENT_CLOSED,
  CAMPAIGN_STATUS_LABEL,
  CAMPAIGN_TRANSITIONS,
  MAX_CAMPAIGN_SUSPENSION_DAYS,
  RUNNING_COLLABORATION_STATUSES,
} from './constants/campaign.constants';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../common/enum/admin-notification.enum';
import { notifyAdmins } from '../admin/util/admin-notification.util';
import { EXPIRED_ESCROW_BATCH } from '../payment/constants/payment.constants';
import { EscrowService } from '../payment/escrow.service';
import { Campaign } from './entities/campaign.entity';
import { CampaignStatusHistory } from './entities/campaign-status-history.entity';
import { CampaignReviewSubmission } from './entities/campaign-review-submission.entity';
import type {
  CampaignActor,
  CampaignTransitionInput,
  CampaignTransitionPatch,
} from './types/campaign.types';
import { Collaboration } from '../collaboration/entities/collaboration.entity';
import { ECollaborationStatus } from '../../common/enum/collaboration-status.enum';
import { CampaignApplication } from '../collaboration/entities/campaign-application.entity';
import {
  ECampaignApplicationRejectReason,
  ECampaignApplicationStatus,
} from '../../common/enum/campaign-application.enum';

@Injectable()
export class CampaignTransitionService {
  private readonly logger = new Logger(CampaignTransitionService.name);

  constructor(
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(CampaignStatusHistory)
    private readonly historyRepository: Repository<CampaignStatusHistory>,
    @InjectRepository(CampaignReviewSubmission)
    private readonly submissionRepository: Repository<CampaignReviewSubmission>,
    @InjectRepository(Collaboration)
    private readonly collaborationRepository: Repository<Collaboration>,
    @InjectRepository(CampaignApplication)
    private readonly applicationRepository: Repository<CampaignApplication>,
    private readonly escrowService: EscrowService,
  ) {}

  @Transactional()
  async apply(input: CampaignTransitionInput): Promise<Campaign> {
    // Chặn trước khi chạm DB: sai luật thì không tốn một câu SQL nào.
    this.assertTransition(input.expectedStatus, input.next, input.actor.type);

    const affected = await this.conditionalUpdate(input);
    if (!affected) {
      throw await this.staleWriteError(input);
    }

    const campaign = await this.campaignRepository.findOneByOrFail({
      id: input.campaignId,
    });

    await this.appendHistory(input, campaign);
    // Mọi đường kết thúc campaign đều qua đây
    if (input.next === ECampaignStatus.CANCELLED) {
      await this.cancelPendingCollaborations(campaign.id);
      await this.escrowService.close(campaign.id);
    }
    if (
      input.expectedStatus === ECampaignStatus.PENDING_APPROVAL &&
      input.actor.type !== ECampaignActorType.ADMIN
    ) {
      await this.submissionRepository.update(
        { campaignId: campaign.id, status: EReviewSubmissionStatus.OPEN },
        { status: EReviewSubmissionStatus.INVALIDATED },
      );
    }
    return campaign;
  }

  // Đóng tuyển sớm: status giữ APPROVED nên không qua apply()/CAMPAIGN_TRANSITIONS,
  // nhưng vẫn tăng version và ghi lịch sử. Kết quả giống hệt lúc hết hạn tự nhiên.
  @Transactional()
  async closeRecruitment(
    brandId: string,
    campaignId: string,
    expectedVersion: number,
  ): Promise<Campaign> {
    const input: CampaignTransitionInput = {
      campaignId,
      brandId,
      expectedVersion,
      expectedStatus: ECampaignStatus.APPROVED,
      next: ECampaignStatus.APPROVED,
      actor: { type: ECampaignActorType.BRAND, id: brandId },
      reasonCode: CAMPAIGN_REASON_RECRUITMENT_CLOSED,
      patch: this.closeRecruitmentPatch(),
    };

    const current = await this.campaignRepository.findOne({
      where: { id: campaignId, brandId },
      select: {
        id: true,
        status: true,
        version: true,
        applicationDeadline: true,
      },
    });
    // Lệch version báo trước: client cầm dữ liệu cũ phải tải lại đã.
    if (!current || current.version !== expectedVersion) {
      throw await this.staleWriteError(input);
    }
    if (current.status !== ECampaignStatus.APPROVED) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_INVALID_TRANSITION,
        message: `campaign is ${CAMPAIGN_STATUS_LABEL[current.status]}, only approved campaigns can close recruitment`,
      });
    }
    if (
      current.applicationDeadline &&
      current.applicationDeadline.getTime() <= Date.now()
    ) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_DEADLINE_PASSED,
        message: 'recruitment is already closed',
      });
    }

    if (!(await this.conditionalUpdate(input))) {
      throw await this.staleWriteError(input);
    }
    const campaign = await this.campaignRepository.findOneByOrFail({
      id: campaignId,
    });
    await this.appendHistory(input, campaign);
    await this.cancelPendingCollaborations(campaignId);
    await this.escrowService.close(campaignId);
    return campaign;
  }

  @Transactional()
  async revise(
    brandId: string,
    campaignId: string,
    expectedVersion: number,
    patch: CampaignTransitionPatch,
  ): Promise<Campaign> {
    const input: CampaignTransitionInput = {
      campaignId,
      brandId,
      expectedVersion,
      expectedStatus: ECampaignStatus.APPROVED,
      next: ECampaignStatus.DRAFT,
      actor: { type: ECampaignActorType.BRAND, id: brandId },
      reasonCode: CAMPAIGN_REASON_CORE_REVISION,
      patch,
    };

    // Mời / duyệt hồ sơ cũng khoá dòng campaign nên không chen collab vào giữa được.
    const current = await this.campaignRepository.findOne({
      where: { id: campaignId, brandId },
      select: { id: true, status: true, version: true },
      lock: { mode: 'pessimistic_write' },
    });
    if (!current) {
      throw new NotFoundException('campaign does not exist');
    }
    if (current.status !== ECampaignStatus.APPROVED) {
      throw new ConflictException({
        businessCode: EBusinessCode.CAMPAIGN_INVALID_TRANSITION,
        message: `campaign is ${CAMPAIGN_STATUS_LABEL[current.status]}, only approved campaigns can be revised`,
        status: current.status,
        version: current.version,
      });
    }

    const collaborations = await this.collaborationRepository.count({
      where: { campaignId, status: Not(ECollaborationStatus.CANCELLED) },
    });
    const applications = await this.applicationRepository.count({
      where: { campaignId, status: ECampaignApplicationStatus.PENDING },
    });
    if (collaborations || applications) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_HAS_CREATORS,
        message: 'campaign already has creators, core fields cannot be revised',
        collaborations,
        applications,
      });
    }

    const campaign = await this.apply(input);
    await this.escrowService.close(campaignId);
    return campaign;
  }

  @Transactional()
  async complete(
    campaignId: string,
    actor: CampaignActor,
    expectedVersion?: number,
  ): Promise<Campaign> {
    const brandId =
      actor.type === ECampaignActorType.BRAND
        ? (actor.id ?? undefined)
        : undefined;
    const input: CampaignTransitionInput = {
      campaignId,
      brandId,
      expectedVersion,
      expectedStatus: ECampaignStatus.APPROVED,
      next: ECampaignStatus.COMPLETED,
      actor,
      patch: this.closeRecruitmentPatch(),
    };

    // Khoá campaign trước (campaign → collab → escrow): tạo hợp tác cũng khoá dòng này.
    const current = await this.campaignRepository.findOne({
      where: { id: campaignId, ...(brandId ? { brandId } : {}) },
      select: { id: true, status: true, version: true },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !current ||
      (expectedVersion !== undefined && current.version !== expectedVersion)
    ) {
      throw await this.staleWriteError(input);
    }
    this.assertTransition(
      current.status,
      ECampaignStatus.COMPLETED,
      actor.type,
    );

    // Khoá cả PENDING: creator nhận lời mời song song phải chờ, không lọt ra ACTIVE
    // sau khi đã đếm. FOR UPDATE không đi được với count(*) nên lấy dòng rồi đếm.
    const open = await this.collaborationRepository.find({
      where: {
        campaignId,
        status: In([
          ECollaborationStatus.PENDING,
          ...RUNNING_COLLABORATION_STATUSES,
        ]),
      },
      select: { id: true, status: true },
      lock: { mode: 'pessimistic_write' },
    });
    const running = open.filter(
      (collab) => collab.status !== ECollaborationStatus.PENDING,
    ).length;
    if (running > 0) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_HAS_ACTIVE_COLLABORATIONS,
        message: `campaign still has ${running} running collaborations`,
        count: running,
      });
    }

    if (!(await this.conditionalUpdate(input))) {
      throw await this.staleWriteError(input);
    }
    const campaign = await this.campaignRepository.findOneByOrFail({
      id: campaignId,
    });
    await this.appendHistory(input, campaign);
    await this.cancelPendingCollaborations(campaignId);
    await this.escrowService.close(campaignId);
    return campaign;
  }

  // Job: campaign đã qua hạn tuyển và không còn hợp tác đang chạy thì COMPLETED.
  async completeFinished(): Promise<number> {
    const rows = await this.campaignRepository.query<{ id: string }[]>(
      `
      SELECT c."id"
        FROM "campaigns" c
       WHERE c."status" = $1
         AND c."application_deadline" < now()
         AND NOT EXISTS (
           SELECT 1 FROM "collaborations" k
            WHERE k."campaign_id" = c."id" AND k."status" = ANY($2)
         )
       ORDER BY c."application_deadline"
       LIMIT $3
      `,
      [
        ECampaignStatus.APPROVED,
        RUNNING_COLLABORATION_STATUSES,
        EXPIRED_ESCROW_BATCH,
      ],
    );

    let completed = 0;
    for (const { id } of rows) {
      try {
        await this.complete(id, { type: ECampaignActorType.SYSTEM, id: null });
        completed++;
      } catch (error) {
        this.logger.error(
          `complete finished campaign failed for ${id}`,
          error as Error,
        );
      }
    }
    if (completed) {
      this.logger.log(`completed ${completed} finished campaigns`);
    }
    return completed;
  }

  // Dời start về trước now() để không vi phạm CHK recruiting_before_deadline.
  private closeRecruitmentPatch(): CampaignTransitionPatch {
    return {
      applicationDeadline: () =>
        `CASE WHEN "application_deadline" > now() THEN now() ELSE "application_deadline" END`,
      recruitingStartAt: () =>
        `CASE WHEN "recruiting_start_at" >= now() THEN now() - interval '1 second' ELSE "recruiting_start_at" END`,
    };
  }

  async rejectExpiredApplications(): Promise<number> {
    const result = await this.applicationRepository
      .createQueryBuilder()
      .update(CampaignApplication)
      .set({
        status: ECampaignApplicationStatus.REJECTED,
        rejectReason: ECampaignApplicationRejectReason.RECRUITMENT_CLOSED,
        decidedAt: () => 'now()',
      })
      .where('status = :pending', {
        pending: ECampaignApplicationStatus.PENDING,
      })
      .andWhere(
        // Đang tạm dừng thì giữ hồ sơ: mở lại sẽ lùi hạn tuyển.
        `campaign_id IN (SELECT "id" FROM "campaigns" WHERE "status" <> :suspended AND ("status" <> :approved OR "application_deadline" <= now()))`,
        {
          approved: ECampaignStatus.APPROVED,
          suspended: ECampaignStatus.SUSPENDED,
        },
      )
      .execute();
    return result.affected ?? 0;
  }

  // Job: nhắc admin mỗi ngày một lần khi campaign tạm dừng quá hạn điều tra.
  @Transactional()
  async remindOverdueSuspensions(): Promise<void> {
    const [rows] = await this.campaignRepository.query<
      [
        { id: string; code: string; title: string; suspended_at: Date }[],
        number,
      ]
    >(
      `
      UPDATE "campaigns" SET "suspension_reminded_at" = now()
       WHERE "id" IN (
         SELECT "id" FROM "campaigns"
          WHERE "status" = $1
            AND "suspended_at" <= now() - make_interval(days => $2::int)
            AND ("suspension_reminded_at" IS NULL
                 OR "suspension_reminded_at" <= now() - interval '1 day')
          ORDER BY "suspended_at"
          LIMIT $3
          FOR UPDATE SKIP LOCKED
       )
      RETURNING "id", "code", "title", "suspended_at"
      `,
      [
        ECampaignStatus.SUSPENDED,
        MAX_CAMPAIGN_SUSPENSION_DAYS,
        EXPIRED_ESCROW_BATCH,
      ],
    );
    await notifyAdmins(
      this.campaignRepository,
      rows.map((row) => ({
        type: EAdminNotificationType.CAMPAIGN_SUSPENSION_OVERDUE,
        resourceType: EAdminNotificationResource.CAMPAIGN,
        resourceId: row.id,
        payload: {
          code: row.code,
          title: row.title,
          suspendedAt: row.suspended_at,
        },
      })),
    );
  }

  private async cancelPendingCollaborations(campaignId: string): Promise<void> {
    const pending = await this.collaborationRepository.find({
      where: { campaignId, status: ECollaborationStatus.PENDING },
      lock: { mode: 'pessimistic_write' },
    });
    for (const collab of pending) {
      await this.collaborationRepository.update(
        { id: collab.id },
        { status: ECollaborationStatus.CANCELLED, cancelledAt: new Date() },
      );
      await this.escrowService.unreserve(collab);
    }
    // Đóng tuyển thì hồ sơ ứng tuyển còn chờ tự động bị từ chối .
    // Job quá hạn đi đường riêng: rejectExpiredApplications.
    await this.applicationRepository.update(
      { campaignId, status: ECampaignApplicationStatus.PENDING },
      {
        status: ECampaignApplicationStatus.REJECTED,
        rejectReason: ECampaignApplicationRejectReason.RECRUITMENT_CLOSED,
        decidedAt: new Date(),
      },
    );
  }

  /** Đích không hợp lệ thì 422, actor không được phép thì 403. */
  private assertTransition(
    from: ECampaignStatus,
    to: ECampaignStatus,
    actor: ECampaignActorType,
  ): void {
    const allowedActors = CAMPAIGN_TRANSITIONS[from][to];
    const fromLabel = CAMPAIGN_STATUS_LABEL[from];
    const toLabel = CAMPAIGN_STATUS_LABEL[to];

    if (!allowedActors) {
      const reachable = this.listTransitions(from);
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.CAMPAIGN_INVALID_TRANSITION,
        message: reachable.length
          ? `cannot move from ${fromLabel} to ${toLabel}; allowed: ${reachable.join(', ')}`
          : `${fromLabel} is a final state and cannot change`,
      });
    }

    if (!allowedActors.includes(actor)) {
      throw new ForbiddenException(
        `only ${allowedActors.join(' or ')} may move ${fromLabel} to ${toLabel}`,
      );
    }
  }

  private listTransitions(
    from: ECampaignStatus,
    actor?: ECampaignActorType,
  ): string[] {
    return ALL_CAMPAIGN_STATUSES.filter((to) => {
      const actors = CAMPAIGN_TRANSITIONS[from][to];
      return actor ? actors?.includes(actor) : Boolean(actors);
    }).map((to) => CAMPAIGN_STATUS_LABEL[to]);
  }

  private async conditionalUpdate(
    input: CampaignTransitionInput,
  ): Promise<number> {
    const query = this.campaignRepository
      .createQueryBuilder()
      .update(Campaign)
      .set({
        ...input.patch,
        ...(input.next === ECampaignStatus.CANCELLED
          ? { cancelledAt: () => 'now()' }
          : {}),
        ...(input.next === ECampaignStatus.COMPLETED
          ? { completedAt: () => 'now()' }
          : {}),
        status: input.next,
        version: () => '"version" + 1',
      })
      .where('id = :id', { id: input.campaignId })
      .andWhere('status = :expectedStatus', {
        expectedStatus: input.expectedStatus,
      });

    if (input.brandId !== undefined) {
      query.andWhere('brand_id = :brandId', { brandId: input.brandId });
    }

    if (input.expectedVersion !== undefined) {
      query.andWhere('version = :expectedVersion', {
        expectedVersion: input.expectedVersion,
      });
    }

    const result = await query.execute();
    return result.affected ?? 0;
  }

  private async staleWriteError(
    input: CampaignTransitionInput,
  ): Promise<HttpException> {
    const current = await this.campaignRepository.findOne({
      where: { id: input.campaignId },
      select: { id: true, brandId: true, status: true, version: true },
    });

    if (!current || (input.brandId && current.brandId !== input.brandId)) {
      return new NotFoundException('campaign does not exist');
    }

    // Kèm dữ liệu mới nhất của server: client phải tải lại được chứ không phải
    // đoán mò xem mình đang lệch cái gì.
    return new ConflictException({
      businessCode: EBusinessCode.CAMPAIGN_VERSION_CONFLICT,
      message:
        current.status !== input.expectedStatus
          ? `campaign is ${CAMPAIGN_STATUS_LABEL[current.status]}, not ${CAMPAIGN_STATUS_LABEL[input.expectedStatus]}`
          : 'campaign was modified by another operation',
      status: current.status,
      version: current.version,
    });
  }

  /** Chỉ ghi thêm. Không có method sửa hay xoá ở đây, và không class nào khác chạm được vào bảng này — đó là toàn bộ cách "append-only" được bảo đảm.*/
  private async appendHistory(
    input: CampaignTransitionInput,
    updated: Campaign,
  ): Promise<void> {
    await this.historyRepository.insert({
      campaignId: updated.id,
      fromStatus: input.expectedStatus,
      toStatus: updated.status,
      // Lấy ngược từ version sau khi tăng, đúng cả khi caller không gửi
      // expectedVersion (SYSTEM).
      beforeVersion: updated.version - 1,
      afterVersion: updated.version,
      actorType: input.actor.type,
      actorId:
        input.actor.type === ECampaignActorType.SYSTEM ? null : input.actor.id,
      reasonCode: input.reasonCode ?? null,
      note: input.note ?? null,
      correlationId: input.correlationId ?? null,
    });
  }
}
