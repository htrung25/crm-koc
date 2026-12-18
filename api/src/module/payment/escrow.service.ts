import {
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { Escrow } from './entities/escrow.entity';
import { WalletService } from './wallet.service';
import { EXPIRED_ESCROW_BATCH } from './constants/payment.constants';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { ECampaignStatus } from '../../common/enum/campaign.enum';
import { ECollaborationStatus } from '../../common/enum/collaboration-status.enum';
import { fromCents, toCents } from '../../common/util/money.util';
import { Collaboration } from '../collaboration/entities/collaboration.entity';

@Injectable()
export class EscrowService {
  private readonly logger = new Logger(EscrowService.name);

  constructor(
    @InjectRepository(Escrow)
    private readonly escrowRepository: Repository<Escrow>,
    @InjectRepository(Collaboration)
    private readonly collaborationRepository: Repository<Collaboration>,
    private readonly walletService: WalletService,
  ) {}

  async shortfall(brandId: string, amount: string): Promise<bigint> {
    const missing =
      toCents(amount) -
      toCents(await this.walletService.availableBalance(brandId));
    return missing > 0n ? (missing + 99n) / 100n : 0n;
  }

  // Duyệt campaign: chuyển cash_budget từ ví brand vào ký quỹ.
  async lock(
    brandId: string,
    campaignId: string,
    amount: string,
  ): Promise<void> {
    const inserted = await this.escrowRepository
      .createQueryBuilder()
      .insert()
      .into(Escrow)
      .values({ campaignId, brandId, heldAmount: amount })
      .orIgnore()
      .returning('campaign_id')
      .execute();
    if ((inserted.raw as unknown[]).length === 0) {
      // Revise đã đóng và hoàn hết ký quỹ: duyệt lại thì khoá theo ngân sách mới.
      const reopened = await this.escrowRepository
        .createQueryBuilder()
        .update(Escrow)
        .set({ heldAmount: amount, closedAt: null })
        .where(
          'campaign_id = :campaignId AND closed_at IS NOT NULL AND held_amount = 0 AND reserved_amount = 0',
          { campaignId },
        )
        .execute();
      if (!reopened.affected) {
        this.logger.error(`escrow inconsistent for campaign ${campaignId}`);
        throw new ConflictException(
          'campaign escrow already exists and is not closed empty',
        );
      }
    }
    if (!(await this.walletService.debit(brandId, amount, campaignId))) {
      throw this.insufficientBalance(amount);
    }
  }

  // Phần ký quỹ chưa giữ chỗ, tính bằng xu. null = campaign chưa có ký quỹ.
  async freeCents(campaignId: string): Promise<bigint | null> {
    const escrow = await this.escrowRepository.findOne({
      where: { campaignId },
      select: { heldAmount: true, reservedAmount: true },
    });
    if (!escrow) return null;
    return toCents(escrow.heldAmount) - toCents(escrow.reservedAmount);
  }

  // Tạo hợp tác: giữ chỗ agreedPrice trong phần ký quỹ còn trống.
  async reserve(campaignId: string, price: string): Promise<void> {
    const reserved = await this.escrowRepository
      .createQueryBuilder()
      .update(Escrow)
      .set({ reservedAmount: () => 'reserved_amount + :price' })
      .where(
        'campaign_id = :campaignId AND closed_at IS NULL AND held_amount - reserved_amount >= :price',
      )
      .setParameters({ campaignId, price })
      .execute();
    if (reserved.affected !== 1) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.ESCROW_INSUFFICIENT,
        message:
          'campaign escrow has no free budget left for this collaboration',
      });
    }
  }

  // Chốt giá thương lượng: delta > 0 brand trả thêm vào ký quỹ, < 0 phần
  // chênh về suất trống của campaign, không về ví.
  async adjust(collab: Collaboration, delta: bigint): Promise<void> {
    if (delta === 0n) return;
    const escrow = await this.requireEscrow(collab);
    const amount = (delta < 0n ? -delta : delta).toString();
    if (delta > 0n) {
      if (
        !(await this.walletService.debit(
          collab.brandId,
          amount,
          escrow.campaignId,
        ))
      ) {
        throw this.insufficientBalance(amount);
      }
      await this.hold(escrow.campaignId, amount);
      return;
    }
    await this.freeSlot(escrow, amount);
  }

  // Hợp tác huỷ: trả suất về phần trống của campaign, không về ví brand.
  async unreserve(collab: Collaboration): Promise<void> {
    const escrow = await this.requireEscrow(collab);
    await this.freeSlot(escrow, this.priceOf(collab));
  }

  // Hợp tác hoàn thành: chuyển agreedPrice từ ký quỹ sang ví creator.
  async payout(collab: Collaboration): Promise<void> {
    const price = this.priceOf(collab);
    const escrow = await this.requireEscrow(collab);
    // false = hợp tác này đã được trả rồi, không cộng lần hai.
    const credited = await this.walletService.creditEarning(
      collab.creatorId,
      collab.id,
      price,
    );
    if (credited) {
      await this.release(escrow.campaignId, price, true);
    }
  }

  // Quá application_deadline thì creator không nhận được lời mời nữa (7015):
  // huỷ lời mời còn PENDING để nhả suất, chạy trước closeExpired.
  async cancelExpiredInvitations(): Promise<number> {
    const rows = await this.escrowRepository.query<{ id: string }[]>(
      `
      SELECT k."id"
        FROM "collaborations" k
        JOIN "campaigns" c ON c."id" = k."campaign_id"
       WHERE k."status" = $1
         AND c."status" = $2
         AND c."application_deadline" < now()
       ORDER BY c."application_deadline"
       LIMIT $3
      `,
      [
        ECollaborationStatus.PENDING,
        ECampaignStatus.APPROVED,
        EXPIRED_ESCROW_BATCH,
      ],
    );

    let cancelled = 0;
    for (const { id } of rows) {
      try {
        if (await this.cancelInvitation(id)) cancelled++;
      } catch (error) {
        this.logger.error(
          `cancel expired invitation failed for collaboration ${id}`,
          error as Error,
        );
      }
    }
    if (cancelled) {
      this.logger.log(`cancelled ${cancelled} expired invitations`);
    }
    return cancelled;
  }

  // Khoá dòng rồi kiểm lại PENDING: brand/creator có thể vừa huỷ trước job.
  @Transactional()
  private async cancelInvitation(id: string): Promise<boolean> {
    const collab = await this.collaborationRepository.findOne({
      where: { id, status: ECollaborationStatus.PENDING },
      lock: { mode: 'pessimistic_write' },
    });
    if (!collab) return false;
    await this.collaborationRepository.update(
      { id },
      { status: ECollaborationStatus.CANCELLED, cancelledAt: new Date() },
    );
    await this.unreserve(collab);
    return true;
  }

  // Đóng tuyển: quá application_deadline thì không ai vào thêm được, phần
  // trống về ví brand. Phần của collab đang chạy ở lại, kết thúc thì đi qua freeSlot.
  async closeExpired(): Promise<number> {
    const rows = await this.escrowRepository.query<{ campaign_id: string }[]>(
      `
      SELECT e."campaign_id"
        FROM "campaign_escrows" e
        JOIN "campaigns" c ON c."id" = e."campaign_id"
       WHERE e."closed_at" IS NULL
         AND c."status" = $1
         AND c."application_deadline" < now()
       ORDER BY c."application_deadline"
       LIMIT $2
      `,
      [ECampaignStatus.APPROVED, EXPIRED_ESCROW_BATCH],
    );

    let closed = 0;
    for (const { campaign_id } of rows) {
      try {
        await this.close(campaign_id);
        closed++;
      } catch (error) {
        this.logger.error(
          `close expired escrow failed for campaign ${campaign_id}`,
          error as Error,
        );
      }
    }
    if (closed) {
      this.logger.log(`closed ${closed} expired campaign escrows`);
    }
    return closed;
  }

  // Campaign huỷ/hết hạn: phần chưa giữ chỗ về ví brand. Phần đang giữ chỗ
  // chờ từng hợp tác kết thúc (xem freeSlot)
  @Transactional()
  async close(campaignId: string): Promise<void> {
    const escrow = await this.escrowRepository.findOne({
      where: { campaignId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!escrow || escrow.closedAt) return;

    const free = toCents(escrow.heldAmount) - toCents(escrow.reservedAmount);
    await this.escrowRepository.update(
      { campaignId },
      { heldAmount: escrow.reservedAmount, closedAt: new Date() },
    );
    if (free > 0n) {
      await this.walletService.credit(escrow.brandId, fromCents(free), {
        campaignId,
      });
    }
  }

  // Campaign đã đóng thì không ai dùng lại suất được nữa: về thẳng ví brand.
  private async freeSlot(escrow: Escrow, amount: string): Promise<void> {
    const closed = escrow.closedAt !== null;
    await this.release(escrow.campaignId, amount, closed);
    if (closed) {
      await this.walletService.credit(escrow.brandId, amount, {
        campaignId: escrow.campaignId,
      });
    }
  }

  // Khoá dòng ký quỹ tới hết transaction: hai hợp tác cùng campaign chi song
  // song thì xếp hàng thay vì cùng đọc một số dư.
  private async requireEscrow(collab: Collaboration): Promise<Escrow> {
    const escrow = collab.campaignId
      ? await this.escrowRepository.findOne({
          where: { campaignId: collab.campaignId },
          lock: { mode: 'pessimistic_write' },
        })
      : null;
    if (!escrow) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.ESCROW_INSUFFICIENT,
        message: 'collaboration has no campaign escrow to pay from',
      });
    }
    return escrow;
  }

  private priceOf(collab: Collaboration): string {
    if (!collab.agreedPrice || BigInt(collab.agreedPrice) <= 0n) {
      throw new UnprocessableEntityException(
        'collaboration has no agreed price',
      );
    }
    return collab.agreedPrice;
  }

  // Tiền brand bù thêm thuộc luôn về hợp tác đang chốt giá.
  private async hold(campaignId: string, amount: string): Promise<void> {
    await this.escrowRepository
      .createQueryBuilder()
      .update(Escrow)
      .set({
        heldAmount: () => 'held_amount + :amount',
        reservedAmount: () => 'reserved_amount + :amount',
      })
      .where('campaign_id = :campaignId')
      .setParameters({ campaignId, amount })
      .execute();
  }

  // spend = true: tiền rời ký quỹ (chi creator); false: chỉ trả về suất trống.
  private async release(
    campaignId: string,
    amount: string,
    spend: boolean,
  ): Promise<void> {
    const released = await this.escrowRepository
      .createQueryBuilder()
      .update(Escrow)
      .set({
        reservedAmount: () => 'reserved_amount - :amount',
        ...(spend ? { heldAmount: () => 'held_amount - :amount' } : {}),
      })
      .where('campaign_id = :campaignId AND reserved_amount >= :amount')
      .setParameters({ campaignId, amount })
      .execute();
    if (released.affected !== 1) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.ESCROW_INSUFFICIENT,
        message: 'campaign escrow does not hold enough to cover this payment',
      });
    }
  }

  private insufficientBalance(amount: string): UnprocessableEntityException {
    return new UnprocessableEntityException({
      businessCode: EBusinessCode.CAMPAIGN_INSUFFICIENT_BALANCE,
      message: `brand wallet does not have ${amount} available`,
    });
  }
}
