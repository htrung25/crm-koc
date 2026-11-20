import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { Transactional } from 'typeorm-transactional';
import { Withdrawal } from './entities/withdrawal.entity';
import { Wallet } from './entities/wallet.entity';
import { WalletTransaction } from './entities/wallet-transaction.entity';
import { BankAccount } from './entities/bank-account.entity';
import { Repository } from 'typeorm';
import { WithdrawalDto } from './dto/withdrawal.dto';
import { WithdrawalFilterDto } from './dto/withdrawal-filter.dto';
import { isUUID } from 'class-validator';
import { validateListQuery } from '../../common/util/list-query.util';
import { paginate, PaginatedResult } from '../../common/util/pagination.util';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { fromCents, percentOf, toCents } from '../../common/util/money.util';
import { assertPaymentRole } from '../../common/util/payment.util';
import type { KycRole } from '../kyc/types/kyc.types';
import { ESortField, ESortOrder } from '../../common/enum/sort-fields.enum';
import {
  EWalletTransactionsStatus,
  EWithdrawalStatus,
} from '../../common/enum/payment.enum';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { ERole } from '../../common/enum/roles.enum';
import { SystemConfigurationService } from '../system-configuration/system-configuration.service';
import { KycService } from '../kyc/kyc.service';
import {
  WITHDRAWAL_CODE_ALPHABET,
  WITHDRAWAL_CODE_ATTEMPTS,
  WITHDRAWAL_CODE_LENGTH,
  WITHDRAWAL_CODE_PREFIX,
  WITHDRAWAL_FEE_PERCENT_KEY,
  WITHDRAWAL_MAX_AMOUNT_KEY,
  WITHDRAWAL_MIN_AMOUNT_KEY,
  WITHDRAWAL_USER_FIELDS,
} from './constants/payment.constants';
import type { WithdrawalItem } from './types/payment.types';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../common/enum/admin-notification.enum';
import { notifyAdmins } from '../admin/util/admin-notification.util';

@Injectable()
export class WithdrawalService {
  constructor(
    @InjectRepository(Withdrawal)
    private readonly withdrawalRepository: Repository<Withdrawal>,
    @InjectRepository(Wallet)
    private readonly walletRepository: Repository<Wallet>,
    @InjectRepository(WalletTransaction)
    private readonly walletTransactionRepository: Repository<WalletTransaction>,
    @InjectRepository(BankAccount)
    private readonly bankAccountRepository: Repository<BankAccount>,
    private readonly configService: SystemConfigurationService,
    private readonly kycService: KycService,
  ) {}

  async createWithdrawal(
    accountId: string,
    role: ERole | null,
    dto: WithdrawalDto,
    idempotencyKey?: string,
  ): Promise<WithdrawalItem> {
    assertPaymentRole(role);
    // Replay trả kết quả gốc trước mọi kiểm tra: KYC đổi sau khi tạo không được biến replay thành 422.
    if (idempotencyKey) {
      const existing = await this.withdrawalRepository.findOneBy({
        accountId,
        idempotencyKey,
      });
      if (existing) {
        return this.findOne(accountId, existing.id);
      }
    }

    // Ví dùng chung mọi vai trò: phải KYC đủ mọi vai trò account đã
    // có profile, không chỉ vai trò trong token. isVerified coi hồ sơ hết hạn là chưa KYC.
    const missingRoles: KycRole[] = [];
    for (const r of await this.profileRoles(accountId, role)) {
      if (!(await this.kycService.isVerified(accountId, r))) {
        missingRoles.push(r);
      }
    }
    if (missingRoles.length) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.WITHDRAWAL_KYC_REQUIRED,
        message: `kyc must be verified before withdrawing: ${missingRoles.join(', ')}`,
        missingRoles,
      });
    }

    for (let attempt = 1; ; attempt++) {
      try {
        const id = await this.insertWithdrawal(accountId, dto, idempotencyKey);
        return await this.findOne(accountId, id);
      } catch (error) {
        const constraint = uniqueViolationOf(error);
        // Request song song cùng key: bên kia thắng, transaction bên này đã
        // rollback nên ví không bị trừ hai lần; trả về lệnh của bên thắng.
        if (
          idempotencyKey &&
          constraint === 'UQ_withdrawals_account_idempotency'
        ) {
          const winner = await this.withdrawalRepository.findOneByOrFail({
            accountId,
            idempotencyKey,
          });
          return this.findOne(accountId, winner.id);
        }
        if (constraint === 'UQ_withdrawals_account_open') {
          throw new ConflictException({
            businessCode: EBusinessCode.WITHDRAWAL_ALREADY_OPEN,
            message:
              'a withdrawal is already pending or processing, contact support to cancel it',
          });
        }
        // Đụng mã giao dịch: cả transaction đã rollback (ví chưa bị trừ), sinh mã mới làm lại.
        if (
          constraint === 'UQ_withdrawals_transaction_code' &&
          attempt < WITHDRAWAL_CODE_ATTEMPTS
        ) {
          continue;
        }
        throw error;
      }
    }
  }

  @Transactional()
  private async insertWithdrawal(
    accountId: string,
    dto: WithdrawalDto,
    idempotencyKey?: string,
  ): Promise<string> {
    const bankAccount = await this.bankAccountRepository.findOneBy({
      id: dto.bankAccountId,
      accountId,
    });
    if (!bankAccount) {
      throw new NotFoundException('bank account does not exist');
    }

    const amountCents = toCents(dto.amount);
    if (amountCents <= 0n) {
      throw new BadRequestException('amount must be greater than 0');
    }
    const [minCents, maxCents] = await Promise.all([
      this.amountLimit(WITHDRAWAL_MIN_AMOUNT_KEY),
      this.amountLimit(WITHDRAWAL_MAX_AMOUNT_KEY),
    ]);
    if (amountCents < minCents) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.WITHDRAWAL_AMOUNT_TOO_SMALL,
        message: `amount must be at least ${fromCents(minCents)}`,
      });
    }
    if (amountCents > maxCents) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.WITHDRAWAL_AMOUNT_TOO_LARGE,
        message: `amount must be at most ${fromCents(maxCents)}`,
      });
    }
    const feeCents = percentOf(amountCents, await this.feePercent());
    if (feeCents >= amountCents) {
      throw new BadRequestException('amount is too small to cover the fee');
    }
    const amount = fromCents(amountCents);

    // Trừ có điều kiện trong một câu: hai lệnh rút song song không thể cùng lọt
    // qua, bên đến sau thấy available_balance đã giảm và nhận 0 dòng.
    const debited = await this.walletRepository
      .createQueryBuilder()
      .update(Wallet)
      .set({
        availableBalance: () => 'available_balance - :amount',
        lockedBalance: () => 'locked_balance + :amount',
      })
      .where('account_id = :accountId AND available_balance >= :amount')
      .setParameters({ accountId, amount })
      .returning('id')
      .execute();
    const walletId = (debited.raw as { id: string }[])[0]?.id;
    if (!walletId) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.WITHDRAWAL_INSUFFICIENT_BALANCE,
        message: 'available balance is less than the withdrawal amount',
      });
    }

    const withdrawal = await this.withdrawalRepository.save(
      this.withdrawalRepository.create({
        accountId,
        bankAccountId: bankAccount.id,
        bankCode: bankAccount.bankCode,
        bankNumber: bankAccount.bankNumber,
        bankName: bankAccount.bankName,
        accountHolderName: bankAccount.accountHolderName,
        amount,
        fee: fromCents(feeCents),
        status: EWithdrawalStatus.PENDING,
        transactionCode: this.generateCode(),
        idempotencyKey: idempotencyKey ?? null,
      }),
    );

    await this.walletTransactionRepository.insert({
      walletId,
      amount: `-${amount}`,
      status: EWalletTransactionsStatus.PENDING,
      withdrawalId: withdrawal.id,
    });

    await notifyAdmins(this.withdrawalRepository, [
      {
        type: EAdminNotificationType.WITHDRAWAL_CREATED,
        resourceType: EAdminNotificationResource.WITHDRAWAL,
        resourceId: withdrawal.id,
        payload: {
          transactionCode: withdrawal.transactionCode,
          amount: withdrawal.amount,
          accountId,
        },
      },
    ]);

    return withdrawal.id;
  }

  //Vai trò đang dùng + mọi vai trò account đã có profile
  private async profileRoles(
    accountId: string,
    current: KycRole,
  ): Promise<KycRole[]> {
    const [row] = await this.withdrawalRepository.query<
      Record<KycRole, boolean>[]
    >(
      `SELECT EXISTS (SELECT 1 FROM "brand_profiles" WHERE "account_id" = $1) AS "brand",
              EXISTS (SELECT 1 FROM "creator_profiles" WHERE "account_id" = $1) AS "creator"`,
      [accountId],
    );
    return ([ERole.BRAND, ERole.CREATOR] as const).filter(
      (r) => r === current || row[r],
    );
  }

  private async feePercent(): Promise<number> {
    const percent = await this.configService.getNumber(
      WITHDRAWAL_FEE_PERCENT_KEY,
    );
    // Config hỏng thì dừng hẳn, không được rút với mức phí đoán mò.
    if (!Number.isFinite(percent) || percent < 0 || percent >= 100) {
      throw new ServiceUnavailableException(
        `${WITHDRAWAL_FEE_PERCENT_KEY} is misconfigured`,
      );
    }
    return percent;
  }

  private async amountLimit(key: string): Promise<bigint> {
    const value = await this.configService.getNumber(key);
    // Config hỏng thì dừng, không mở cửa rút với hạn mức đoán mò.
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new ServiceUnavailableException(`${key} is misconfigured`);
    }
    return toCents(String(value));
  }

  private generateCode(): string {
    const bytes = randomBytes(WITHDRAWAL_CODE_LENGTH);
    let code = '';
    for (const byte of bytes) {
      code += WITHDRAWAL_CODE_ALPHABET[byte % WITHDRAWAL_CODE_ALPHABET.length];
    }
    return `${WITHDRAWAL_CODE_PREFIX}${code}`;
  }

  async findAll(
    accountId: string,
    query: WithdrawalFilterDto = {},
  ): Promise<PaginatedResult<WithdrawalItem>> {
    if (typeof accountId !== 'string' || !isUUID(accountId)) {
      throw new BadRequestException('invalid accountId');
    }
    const filters = validateListQuery(WithdrawalFilterDto, query);
    const sortBy = filters.sortBy ?? ESortField.CREATED_AT;
    const sortOrder = filters.sortOrder ?? ESortOrder.DESC;

    // sortBy đã qua IsIn nên chỉ có tên cột do server định nghĩa lọt vào SQL.
    const qb = this.withdrawalRepository
      .createQueryBuilder('withdrawal')
      .select(WITHDRAWAL_USER_FIELDS.map((f) => `withdrawal.${f}`))
      .where('withdrawal.accountId = :accountId', { accountId })
      .orderBy(`withdrawal.${sortBy}`, sortOrder)
      .addOrderBy('withdrawal.id', ESortOrder.ASC);

    return paginate(qb, filters);
  }

  async findOne(accountId: string, id: string): Promise<WithdrawalItem> {
    // Ràng accountId trong WHERE: lệnh của người khác trả 404, không 403,
    // để không xác nhận id đó có tồn tại.
    const withdrawal = await this.withdrawalRepository
      .createQueryBuilder('withdrawal')
      .select(WITHDRAWAL_USER_FIELDS.map((f) => `withdrawal.${f}`))
      .where('withdrawal.id = :id AND withdrawal.accountId = :accountId', {
        id,
        accountId,
      })
      .getOne();
    if (!withdrawal) {
      throw new NotFoundException('withdrawal does not exist');
    }
    return withdrawal;
  }
}
