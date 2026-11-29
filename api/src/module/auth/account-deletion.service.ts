import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { EAccountStatus } from '../../common/enum/account-statuses.enum';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { ECampaignApplicationStatus } from '../../common/enum/campaign-application.enum';
import { ERole } from '../../common/enum/roles.enum';
import { AccountCacheService } from '../../security/account-cache.service';
import { SessionService } from '../../security/session.service';
import { AuthEntity } from './entities/auth.entity';
import { BrandProfile } from '../brand/entities/brand-profile.entity';
import { CampaignApplication } from '../collaboration/entities/campaign-application.entity';
import { CreatorProfile } from '../creator/entities/creator-profile.entity';
import { SocialAccount } from '../creator/entities/social-account.entity';
import {
  DELETED_ACCOUNT_NAME,
  DELETED_EMAIL_DOMAIN,
  DELETION_BLOCKING_CAMPAIGN_STATUSES,
  DELETION_BLOCKING_COLLABORATION_STATUSES,
  DELETION_BLOCKING_WITHDRAWAL_STATUSES,
} from './constants/account-deletion.constants';
import { KycService } from '../kyc/kyc.service';

type DeletableRole = ERole.BRAND | ERole.CREATOR;

/**
 * Xoá mềm: ví, nạp/rút, ký quỹ, campaign, hợp tác đều FK RESTRICT nên không xoá cứng được,
 * và cũng không nên — đó là sổ sách tài chính. Chỉ ẩn dữ liệu cá nhân rồi khoá account.
 * Không khai trong AuthModule (vòng import): BrandModule khai và export, AdminModule nhận qua BrandModule.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    @InjectRepository(BrandProfile)
    private readonly brandRepository: Repository<BrandProfile>,
    @InjectRepository(CreatorProfile)
    private readonly creatorRepository: Repository<CreatorProfile>,
    @InjectRepository(SocialAccount)
    private readonly socialAccountRepository: Repository<SocialAccount>,
    @InjectRepository(CampaignApplication)
    private readonly applicationRepository: Repository<CampaignApplication>,
    private readonly sessionService: SessionService,
    private readonly accountCache: AccountCacheService,
    private readonly kycService: KycService,
  ) {}

  async softDelete(
    accountId: string,
    role: DeletableRole,
    reason: string,
  ): Promise<void> {
    await this.anonymize(accountId, reason);
    // Sau commit: xoá cache sớm hơn thì request khác có thể nạp lại bản cũ.
    await this.sessionService.deleteAllByAccount(accountId);
    await this.accountCache.invalidate(accountId);
    this.logger.warn(`Account ${accountId} (${role}) đã bị xoá mềm: ${reason}`);
  }

  @Transactional()
  private async anonymize(accountId: string, reason: string): Promise<void> {
    // Tìm theo id, không theo vai trò đang dùng: account đổi được brand ↔ creator
    // mà id giữ nguyên, xoá từ danh sách nào cũng phải xoá được.
    const account = await this.authRepository.findOne({
      where: { id: accountId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!account || account.accountRole === ERole.ADMIN) {
      throw new NotFoundException('account not found');
    }
    if (account.status === EAccountStatus.DELETED) {
      throw new ConflictException('account is already deleted');
    }
    await this.assertDeletable(accountId);

    // Email mới giải phóng địa chỉ cũ để người dùng đăng ký lại được.
    const email = `deleted+${accountId}@${DELETED_EMAIL_DOMAIN}`;
    await this.authRepository.update(accountId, {
      email,
      name: DELETED_ACCOUNT_NAME,
      phone: null,
      password: null,
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      status: EAccountStatus.DELETED,
      statusReason: reason,
    });
    // Liên kết Google: xoá để tài khoản Google đó tạo được account mới.
    await this.authRepository.query(
      'DELETE FROM "account_identities" WHERE "account_id" = $1',
      [accountId],
    );

    // Ẩn danh MỌI profile của account, không chỉ vai trò đang xoá; profile
    // không tồn tại thì update 0 dòng.
    await this.brandRepository.update(
      { accountId },
      {
        email,
        brandName: null,
        companyName: null,
        taxCode: null,
        phone: null,
        website: null,
        industry: null,
        logoUrl: null,
        description: null,
        address: null,
        contactName: null,
        contactPhone: null,
      },
    );

    await this.creatorRepository.update(
      { accountId },
      {
        email,
        displayName: null,
        phone: null,
        bio: null,
        avatarUrl: null,
        dateOfBirth: null,
        gender: null,
        city: null,
        address: null,
        portfolioUrl: null,
      },
    );
    // Token mạng xã hội là bí mật của creator; xoá cũng nhả UNIQUE (platform, external id).
    await this.socialAccountRepository.delete({ creatorProfileId: accountId });
    await this.applicationRepository.update(
      { creatorId: accountId, status: ECampaignApplicationStatus.PENDING },
      { status: ECampaignApplicationStatus.WITHDRAWN, decidedAt: new Date() },
    );
    // Cùng transaction (repository của KycService cũng do typeorm-transactional lái).
    await this.kycService.expireForDeletedAccount(accountId);
  }

  private async assertDeletable(accountId: string): Promise<void> {
    const [row] = await this.authRepository.query<
      {
        walletBalance: boolean;
        pendingWithdrawal: boolean;
        runningCampaign: boolean;
        openCollaboration: boolean;
      }[]
    >(
      `
      SELECT
        COALESCE((SELECT w."available_balance" + w."locked_balance" > 0
                    FROM "wallets" w WHERE w."account_id" = $1), false) AS "walletBalance",
        EXISTS (SELECT 1 FROM "withdrawals"
                 WHERE "account_id" = $1 AND "status" = ANY($2))        AS "pendingWithdrawal",
        EXISTS (SELECT 1 FROM "campaigns"
                 WHERE "brand_id" = $1 AND "status" = ANY($3))          AS "runningCampaign",
        EXISTS (SELECT 1 FROM "collaborations"
                 WHERE $1 IN ("brand_id", "creator_id") AND "status" = ANY($4)) AS "openCollaboration"
      `,
      [
        accountId,
        DELETION_BLOCKING_WITHDRAWAL_STATUSES,
        DELETION_BLOCKING_CAMPAIGN_STATUSES,
        DELETION_BLOCKING_COLLABORATION_STATUSES,
      ],
    );
    const blockers = Object.entries(row)
      .filter(([, blocked]) => blocked)
      .map(([name]) => name);
    if (blockers.length) {
      throw new ConflictException({
        businessCode: EBusinessCode.ACCOUNT_DELETION_BLOCKED,
        message: `account cannot be deleted yet: ${blockers.join(', ')}`,
        blockers,
      });
    }
  }
}
