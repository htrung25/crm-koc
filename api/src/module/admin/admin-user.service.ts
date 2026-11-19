import { validateListQuery } from '../../common/util/list-query.util';
import { definedOnly } from '../../common/util/object.util';
import {
  findAccountOfRole,
  listAccountsOfRole,
} from './util/account-list.util';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import { AdminStatus } from './constants/status.enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ERole } from '../../common/enum/roles.enum';
import { EAccountStatus } from '../../common/enum/account-statuses.enum';
import { BLOCKED_ACCOUNT_STATUSES } from '../../common/constants/account.constants';
import { PaginatedResult } from '../../common/util/pagination.util';
import { AccountCacheService } from '../../security/account-cache.service';
import { AuthEntity } from '../auth/entities/auth.entity';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { AdminFilterDto } from './dto/admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';
import { EAdminRole } from './constants/admin-roles.enum';
import { AdminUser } from './entities/admin-user.entity';
import { IpWhitelistService } from './ip-whitelist.service';
import { SessionService } from '../../security/session.service';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { assertNumericEnum } from '../../common/util/enum-assert.util';

import {
  EAuditLogCategory,
  ELoginAction,
} from '../../common/enum/audit-log.enum';
import { AuditLogService } from './audit-log.service';

import type { AdminListRow } from './interfaces/admin.interfaces';
import type { AdminDetail } from './types/admin.types';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    // Chỉ để đồng bộ bản sao email trong admin_users khi accounts.email đổi.
    @InjectRepository(AdminUser)
    private readonly adminUserRepository: Repository<AdminUser>,
    private readonly accountCache: AccountCacheService,
    private readonly ipWhitelistService: IpWhitelistService,
    private readonly sessionService: SessionService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async findAll(query: AdminFilterDto): Promise<PaginatedResult<AdminListRow>> {
    query = validateListQuery(AdminFilterDto, query);
    const page = await listAccountsOfRole(
      this.authRepository,
      ERole.ADMIN,
      query,
    );

    // Một truy vấn cho cả trang thay vì đọc từng dòng => tránh N+1.
    const securityInfo = await this.ipWhitelistService.getManyByAdminIds(
      page.data.map((account) => account.id),
    );

    return {
      ...page,
      data: page.data.map((account) => {
        // Vắng dòng admin_users = admin thường, không giới hạn IP. Giống hệt
        // fail-safe của getSecurityInfo, không phải 404.
        const info = securityInfo.get(account.id);
        return {
          ...account,
          ipWhitelist: info?.ipWhitelist ?? null,
          adminRole: info?.adminRole ?? EAdminRole.ADMIN,
        };
      }),
    };
  }

  @Transactional()
  async updateStatus(
    callerId: string,
    id: string,
    dto: UpdateAdminUserDto,
  ): Promise<AuthenticatedAccount> {
    const account = await this.authRepository.findOneBy({ id });
    if (!account) {
      throw new NotFoundException('account not found');
    }
    // Dữ liệu cá nhân đã bị xoá: mở lại chỉ tạo ra một account ma.
    if (account.status === EAccountStatus.DELETED) {
      throw new ConflictException(
        'account was deleted and cannot change status',
      );
    }

    const next = assertNumericEnum(EAccountStatus, dto.status, 'status');
    if (next !== EAccountStatus.ACTIVE) {
      await this.assertAdminAccessKept(callerId, id);
    }
    account.status = next;
    if (dto.statusReason !== undefined) {
      account.statusReason = dto.statusReason;
    }

    const saved = await this.authRepository.save(account);
    // writeRequired: audit lỗi bị nuốt thì COMMIT thành ROLLBACK lặng lẽ.
    // Ghi trước revokeAccess để rollback không huỷ phiên oan.
    await this.auditLogService.writeRequired({
      category: EAuditLogCategory.AUDIT,
      action: ELoginAction.UPDATE,
      accountId: callerId,
      resourceType: 'admin_user',
      resourceId: id,
      metadata: {
        status: account.status,
        statusReason: account.statusReason,
      },
    });
    await this.revokeAccess(id, account.status);

    const { password: _password, ...result } = saved;
    return result;
  }

  // Cắt quyền truy cập của một account về BANNED.
  private async revokeAccess(
    accountId: string,
    status?: EAccountStatus,
  ): Promise<void> {
    const locked =
      status === undefined || BLOCKED_ACCOUNT_STATUSES.includes(status);

    if (locked) {
      const revoked = await this.sessionService.deleteAllByAccount(accountId);
      if (revoked) {
        this.logger.warn(`Account ${accountId} bị khoá, huỷ ${revoked} phiên`);
      }
    }
    await this.accountCache.invalidate(accountId);
  }

  async findAdminById(id: string): Promise<AdminDetail> {
    const account = await this.requireAdmin(id);
    // MỘT truy vấn admin_users duy nhất lấy cả adminRole lẫn whitelist.
    // Không có dòng => admin thường, KHÔNG giới hạn IP (không phải 404):
    // getSecurityInfo() đã tự fail-safe, không ném lỗi.
    const { adminRole, entries } =
      await this.ipWhitelistService.getSecurityInfo(id);
    return { ...this.toAdminResponse(account, entries), adminRole };
  }

  @Transactional()
  async updateAdminById(
    id: string,
    dto: UpdateAdminUserDto,
    caller: { accountId: string; clientIp: string },
  ): Promise<AdminDetail> {
    let account = await this.requireAdmin(id);
    if (dto.status !== undefined && dto.status !== EAccountStatus.ACTIVE) {
      await this.assertAdminAccessKept(caller.accountId, id);
    }
    account = await this.applyAccountFields(account, dto);

    let entries: string[];
    let adminRole: EAdminRole;
    if (dto.ipWhitelist !== undefined) {
      const isSelf = caller.accountId === id;
      const overridden = dto.acknowledgeSelfLockout === true;

      if (isSelf && overridden) {
        // Ghi log vì đây là lối thoát khỏi một bất biến an toàn: cần vết để
        // truy khi sau này có người mất quyền vào mà không rõ vì sao.
        this.logger.warn(
          `Admin ${id} tự đặt whitelist bỏ qua kiểm tra tự khoá từ IP ${caller.clientIp}`,
        );
      }

      const result = await this.ipWhitelistService.setWhitelist(
        id,
        dto.ipWhitelist ?? '',
        isSelf && !overridden ? caller.clientIp : undefined,
      );
      entries = result.entries;
      adminRole = result.adminRole;
    } else {
      const info = await this.ipWhitelistService.getSecurityInfo(id);
      entries = info.entries;
      adminRole = info.adminRole;
    }

    const result = { ...this.toAdminResponse(account, entries), adminRole };
    await this.auditLogService.writeRequired({
      category: EAuditLogCategory.AUDIT,
      action: ELoginAction.UPDATE,
      accountId: caller.accountId,
      ipAddress: caller.clientIp,
      resourceType: 'admin_user',
      resourceId: id,
      metadata: { ...dto },
    });
    return result;
  }

  @Transactional()
  async deleteAdminById(callerId: string, id: string): Promise<AdminDetail> {
    const response = await this.findAdminById(id);
    await this.assertAdminAccessKept(callerId, id);
    await this.authRepository.delete(id);
    await this.auditLogService.writeRequired({
      category: EAuditLogCategory.AUDIT,
      action: ELoginAction.DELETE,
      accountId: callerId,
      resourceType: 'admin_user',
      resourceId: id,
      metadata: { email: response.email, name: response.name },
    });
    await this.revokeAccess(id);

    return response;
  }

  /** Không tự khoá/xoá chính mình, và luôn còn ≥ 1 super admin hoạt động. */
  private async assertAdminAccessKept(
    callerId: string,
    targetId: string,
  ): Promise<void> {
    if (callerId === targetId) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.ADMIN_CANNOT_REMOVE_SELF,
        message: 'you cannot ban, suspend or delete your own account',
      });
    }
    // Khoá trước rồi mới đếm bằng câu lệnh mới: hai super admin khoá nhau cùng
    // lúc thì người sau đợi, rồi thấy số đã giảm.
    await this.adminUserRepository.query(
      // ORDER BY: mọi transaction khoá cùng thứ tự thì không deadlock.
      `SELECT 1 FROM "admin_users" WHERE "admin_role" = $1 ORDER BY "account_id" FOR UPDATE`,
      [EAdminRole.SUPER_ADMIN],
    );
    const [row] = await this.adminUserRepository.query<
      { target: boolean; others: number }[]
    >(
      `
      SELECT COALESCE(bool_or(au."account_id" = $4), false) AS target,
             count(*) FILTER (WHERE au."account_id" <> $4)::int AS others
        FROM "admin_users" au
        JOIN "accounts" a ON a."id" = au."account_id"
       WHERE au."admin_role" = $1 AND au."status" = $2 AND a."status" = $3
      `,
      [
        EAdminRole.SUPER_ADMIN,
        AdminStatus.ACTIVE,
        EAccountStatus.ACTIVE,
        targetId,
      ],
    );
    if (row.target && row.others === 0) {
      throw new UnprocessableEntityException({
        businessCode: EBusinessCode.LAST_SUPER_ADMIN,
        message: 'at least one active super admin must remain',
      });
    }
  }

  private async applyAccountFields(
    account: AuthEntity,
    dto: UpdateAdminUserDto,
  ): Promise<AuthEntity> {
    // Khai theo kiểu entity: DTO lệch kiểu với cột là tsc báo lỗi.
    // status đã qua @IsEnum của DTO.
    const patch: Partial<AuthEntity> = definedOnly({
      name: dto.name,
      phone: dto.phone,
      statusReason: dto.statusReason,
      status: dto.status,
    });
    Object.assign(account, patch);
    let touched = Object.keys(patch).length > 0;

    const email =
      dto.email === undefined ? undefined : dto.email.trim().toLowerCase();
    if (email !== undefined && email !== account.email) {
      account.email = email;
      touched = true;
    }

    if (!touched) return account;

    let saved: AuthEntity;
    try {
      saved = await this.authRepository.save(account);
      if (email !== undefined) {
        // admin_users giữ bản sao email cho hồ sơ admin; không đồng bộ thì
        // GET /admin/profile/me trả email cũ mãi.
        await this.adminUserRepository.update(
          { accountId: account.id },
          { email },
        );
      }
    } catch (error) {
      // Ràng buộc duy nhất duy nhất chạm được từ đây là accounts.email.
      if (uniqueViolationOf(error) !== null) {
        throw new ConflictException('email already exists');
      }
      throw error;
    }

    await this.revokeAccess(account.id, account.status);
    return saved;
  }

  /** Tài khoản phải tồn tại VÀ là admin: chỉ admin mới có dòng admin_users. */
  private requireAdmin(id: string): Promise<AuthEntity> {
    return findAccountOfRole(this.authRepository, id, ERole.ADMIN);
  }

  /** Danh sách rỗng trả về null, đúng ngữ nghĩa "không giới hạn IP". */
  private toAdminResponse(
    account: AuthEntity,
    entries: string[],
  ): AuthenticatedAccount & { ipWhitelist: string | null } {
    const { password: _password, ...result } = account;
    return {
      ...result,
      ipWhitelist: entries.length ? entries.join(',') : null,
    };
  }
}
