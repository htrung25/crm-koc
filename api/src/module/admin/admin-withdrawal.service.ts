import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional, runOnTransactionCommit } from 'typeorm-transactional';
import {
  EAuditLogCategory,
  EWithdrawalAuditAction,
} from '../../common/enum/audit-log.enum';
import {
  EWalletTransactionsStatus,
  EWithdrawalStatus,
} from '../../common/enum/payment.enum';
import { ESortOrder } from '../../common/enum/sort-fields.enum';
import {
  applyCreatedAtRange,
  applyEqualityFilters,
  assertCreatedAtRange,
  validateListQuery,
} from '../../common/util/list-query.util';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { EmailQueueService } from '../../infra/email/email-queue.service';
import { JOB_SEND_WITHDRAWAL_REJECTED } from '../../infra/queue/queue-names';
import { Wallet } from '../payment/entities/wallet.entity';
import { WalletTransaction } from '../payment/entities/wallet-transaction.entity';
import { Withdrawal } from '../payment/entities/withdrawal.entity';
import { AuditLogService } from './audit-log.service';
import { ADMIN_WITHDRAWAL_FIELDS } from './constants/admin-withdrawal.constants';
import { EAdminRole } from './constants/admin-roles.enum';
import {
  AdminWithdrawalFilterDto,
  CompleteWithdrawalDto,
  FailWithdrawalDto,
  RejectWithdrawalDto,
} from './dto/admin-withdrawal.dto';
import { AdminUser } from './entities/admin-user.entity';

const OPEN_STATUSES = [EWithdrawalStatus.PENDING, EWithdrawalStatus.PROCESSING];

@Injectable()
export class AdminWithdrawalService {
  private readonly logger = new Logger(AdminWithdrawalService.name);

  constructor(
    @InjectRepository(Withdrawal)
    private readonly withdrawalRepository: Repository<Withdrawal>,
    @InjectRepository(Wallet)
    private readonly walletRepository: Repository<Wallet>,
    @InjectRepository(WalletTransaction)
    private readonly ledgerRepository: Repository<WalletTransaction>,
    @InjectRepository(AdminUser)
    private readonly adminUserRepository: Repository<AdminUser>,
    private readonly auditLogService: AuditLogService,
    private readonly emailQueue: EmailQueueService,
  ) {}

  async findAll(
    query: AdminWithdrawalFilterDto,
  ): Promise<PaginatedResult<Withdrawal>> {
    query = validateListQuery(AdminWithdrawalFilterDto, query);
    assertCreatedAtRange(query);

    // Mặc định là hàng đợi mở, cũ nhất trước: khớp IDX_withdrawals_open_queue.
    const qb = this.withdrawalRepository
      .createQueryBuilder('withdrawal')
      .select(ADMIN_WITHDRAWAL_FIELDS.map((f) => `withdrawal.${f}`));
    if (query.status === undefined) {
      qb.where('withdrawal.status IN (:...open)', { open: OPEN_STATUSES });
    }
    applyEqualityFilters(qb, 'withdrawal', {
      status: query.status,
      accountId: query.accountId,
    });
    applyCreatedAtRange(qb, 'withdrawal', query);
    qb.orderBy('withdrawal.createdAt', ESortOrder.ASC).addOrderBy(
      'withdrawal.id',
      ESortOrder.ASC,
    );
    return paginate(qb, query);
  }

  async findOne(id: string) {
    const withdrawal = await this.withdrawalRepository
      .createQueryBuilder('withdrawal')
      .select(ADMIN_WITHDRAWAL_FIELDS.map((f) => `withdrawal.${f}`))
      .where('withdrawal.id = :id', { id })
      .getOne();
    if (!withdrawal) throw new NotFoundException('withdrawal does not exist');
    const ledger = await this.ledgerRepository.findOneBy({ withdrawalId: id });
    return { ...withdrawal, ledger };
  }

  @Transactional()
  async claim(adminId: string, id: string) {
    const withdrawal = await this.lock(id, [EWithdrawalStatus.PENDING]);
    await this.withdrawalRepository.update(
      { id },
      {
        status: EWithdrawalStatus.PROCESSING,
        reviewedBy: adminId,
        processingStartedAt: new Date(),
      },
    );
    await this.audit(adminId, EWithdrawalAuditAction.PROCESSING, withdrawal);
    return this.findOne(id);
  }

  @Transactional()
  async release(adminId: string, id: string) {
    const withdrawal = await this.lock(id, [EWithdrawalStatus.PROCESSING]);
    await this.withdrawalRepository.update(
      { id },
      {
        status: EWithdrawalStatus.PENDING,
        reviewedBy: null,
        processingStartedAt: null,
        processingRemindedAt: null,
      },
    );
    await this.audit(adminId, EWithdrawalAuditAction.RELEASE, withdrawal);
    return this.findOne(id);
  }

  async complete(adminId: string, id: string, dto: CompleteWithdrawalDto) {
    try {
      return await this.completeInTransaction(adminId, id, dto);
    } catch (error) {
      if (uniqueViolationOf(error) === 'UQ_withdrawals_bank_transaction_id') {
        throw new ConflictException(
          'bankTransactionId is already recorded on another withdrawal',
        );
      }
      throw error;
    }
  }

  @Transactional()
  private async completeInTransaction(
    adminId: string,
    id: string,
    dto: CompleteWithdrawalDto,
  ) {
    const withdrawal = await this.lock(id, [EWithdrawalStatus.PROCESSING]);
    await this.assertCanDecide(adminId, withdrawal);

    const now = new Date();
    await this.withdrawalRepository.update(
      { id },
      {
        status: EWithdrawalStatus.COMPLETED,
        bankTransactionId: dto.bankTransactionId,
        reviewedBy: adminId,
        reviewedAt: now,
        processedAt: now,
      },
    );
    const walletId = await this.settleLedger(
      id,
      EWalletTransactionsStatus.COMPLETED,
    );
    // Tiền đã rời hệ thống: chỉ trừ locked, đúng amount (không reset về 0).
    const debited = await this.walletRepository
      .createQueryBuilder()
      .update(Wallet)
      .set({ lockedBalance: () => 'locked_balance - :amount' })
      .where('id = :walletId AND locked_balance >= :amount')
      .setParameters({ walletId, amount: withdrawal.amount })
      .execute();
    if (debited.affected !== 1) {
      throw new InternalServerErrorException(
        `wallet ${walletId} locked balance is below withdrawal ${id}`,
      );
    }

    await this.audit(adminId, EWithdrawalAuditAction.COMPLETE, withdrawal, {
      bankTransactionId: dto.bankTransactionId,
    });
    return this.findOne(id);
  }

  @Transactional()
  async reject(adminId: string, id: string, dto: RejectWithdrawalDto) {
    const withdrawal = await this.lock(id, OPEN_STATUSES);
    await this.assertCanDecide(adminId, withdrawal);

    await this.withdrawalRepository.update(
      { id },
      {
        status: EWithdrawalStatus.REJECTED,
        rejectReason: dto.rejectReason,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    );
    await this.refund(id, withdrawal.amount);
    await this.audit(adminId, EWithdrawalAuditAction.REJECT, withdrawal, {
      rejectReason: dto.rejectReason,
    });

    // Sau commit: rollback thì không gửi mail báo từ chối sai.
    runOnTransactionCommit(() => {
      this.emailQueue
        .enqueueWithdrawalEmail(JOB_SEND_WITHDRAWAL_REJECTED, id)
        .catch((error: unknown) =>
          this.logger.error(
            `enqueue rejection email failed for withdrawal ${id}`,
            error as Error,
          ),
        );
    });
    return this.findOne(id);
  }

  @Transactional()
  async fail(adminId: string, id: string, dto: FailWithdrawalDto) {
    // Không có COMPLETED → FAILED: chỉ lệnh đang xử lý mới thất bại được.
    const withdrawal = await this.lock(id, [EWithdrawalStatus.PROCESSING]);
    await this.assertCanDecide(adminId, withdrawal);

    await this.withdrawalRepository.update(
      { id },
      {
        status: EWithdrawalStatus.FAILED,
        adminNote: dto.adminNote,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    );
    await this.refund(id, withdrawal.amount);
    await this.audit(adminId, EWithdrawalAuditAction.FAIL, withdrawal, {
      adminNote: dto.adminNote,
    });
    return this.findOne(id);
  }

  /** Khoá dòng trước khi kiểm trạng thái: hai admin cùng bấm thì người sau chờ rồi nhận 409. */
  private async lock(
    id: string,
    allowed: EWithdrawalStatus[],
  ): Promise<Withdrawal> {
    const withdrawal = await this.withdrawalRepository.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!withdrawal) throw new NotFoundException('withdrawal does not exist');
    if (!allowed.includes(withdrawal.status)) {
      throw new ConflictException(
        `withdrawal is ${EWithdrawalStatus[withdrawal.status].toLowerCase()}, expected ${allowed
          .map((s) => EWithdrawalStatus[s].toLowerCase())
          .join(' or ')}`,
      );
    }
    return withdrawal;
  }

  /** Lệnh đang PROCESSING chỉ người đã nhận hoặc SuperAdmin được chốt. */
  private async assertCanDecide(
    adminId: string,
    withdrawal: Withdrawal,
  ): Promise<void> {
    if (
      withdrawal.status !== EWithdrawalStatus.PROCESSING ||
      withdrawal.reviewedBy === adminId
    ) {
      return;
    }
    const admin = await this.adminUserRepository.findOne({
      where: { accountId: adminId },
      select: { accountId: true, adminRole: true },
    });
    if (admin?.adminRole !== EAdminRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'only the admin who claimed this withdrawal or a super admin can decide it',
      );
    }
  }

  /** Chốt dòng ledger đang treo của lệnh, trả về ví của nó. */
  private async settleLedger(
    withdrawalId: string,
    status: EWalletTransactionsStatus,
  ): Promise<string> {
    const result = await this.ledgerRepository
      .createQueryBuilder()
      .update(WalletTransaction)
      .set({
        status,
        completedAt:
          status === EWalletTransactionsStatus.COMPLETED ? new Date() : null,
      })
      .where('withdrawal_id = :withdrawalId AND status = :pending', {
        withdrawalId,
        pending: EWalletTransactionsStatus.PENDING,
      })
      .returning('wallet_id')
      .execute();
    const walletId = (result.raw as { wallet_id: string }[])[0]?.wallet_id;
    if (!walletId) {
      throw new InternalServerErrorException(
        `withdrawal ${withdrawalId} has no pending ledger row`,
      );
    }
    return walletId;
  }

  /** Từ chối/thất bại: trả đủ amount về available (phí không thu), ledger → REVERSED. */
  private async refund(withdrawalId: string, amount: string): Promise<void> {
    const walletId = await this.settleLedger(
      withdrawalId,
      EWalletTransactionsStatus.REVERSED,
    );
    const refunded = await this.walletRepository
      .createQueryBuilder()
      .update(Wallet)
      .set({
        lockedBalance: () => 'locked_balance - :amount',
        availableBalance: () => 'available_balance + :amount',
      })
      .where('id = :walletId AND locked_balance >= :amount')
      .setParameters({ walletId, amount })
      .execute();
    if (refunded.affected !== 1) {
      throw new InternalServerErrorException(
        `wallet ${walletId} locked balance is below withdrawal ${withdrawalId}`,
      );
    }
  }

  private async audit(
    adminId: string,
    action: EWithdrawalAuditAction,
    withdrawal: Withdrawal,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    // Xử lý thay người đã nhận thì ghi lại người đó.
    const claimedBy =
      withdrawal.reviewedBy && withdrawal.reviewedBy !== adminId
        ? withdrawal.reviewedBy
        : undefined;
    await this.auditLogService.writeRequired({
      category: EAuditLogCategory.APPROVAL,
      action,
      accountId: adminId,
      resourceType: 'withdrawal',
      resourceId: withdrawal.id,
      metadata: {
        transactionCode: withdrawal.transactionCode,
        amount: withdrawal.amount,
        ...(claimedBy && { claimedBy }),
        ...extra,
      },
    });
  }
}
