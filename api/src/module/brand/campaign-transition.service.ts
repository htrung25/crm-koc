import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import {
  ECampaignActorType,
  ECampaignStatus,
  EReviewSubmissionStatus,
} from '../../common/enum/campaign.enum';
import {
  ALL_CAMPAIGN_STATUSES,
  CAMPAIGN_REASON_RECRUITMENT_CLOSED,
  CAMPAIGN_STATUS_LABEL,
  CAMPAIGN_TRANSITIONS,
} from './constants/campaign.constants';
import { EscrowService } from '../payment/escrow.service';
import { Campaign } from './entities/campaign.entity';
import { CampaignStatusHistory } from './entities/campaign-status-history.entity';
import { CampaignReviewSubmission } from './entities/campaign-review-submission.entity';
import type { CampaignTransitionInput } from './types/campaign.types';
import { Collaboration } from '../collaboration/entities/collaboration.entity';
import { ECollaborationStatus } from '../../common/enum/collaboration-status.enum';

@Injectable()
export class CampaignTransitionService {
  constructor(
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(CampaignStatusHistory)
    private readonly historyRepository: Repository<CampaignStatusHistory>,
    @InjectRepository(CampaignReviewSubmission)
    private readonly submissionRepository: Repository<CampaignReviewSubmission>,
    @InjectRepository(Collaboration)
    private readonly collaborationRepository: Repository<Collaboration>,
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
      patch: {
        applicationDeadline: () => 'now()',
        recruitingStartAt: () =>
          `CASE WHEN "recruiting_start_at" >= now() THEN now() - interval '1 second' ELSE "recruiting_start_at" END`,
      },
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
