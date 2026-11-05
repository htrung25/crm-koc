import {
  validateListQuery,
  assertCreatedAtRange,
} from '../../common/util/list-query.util';
import {
  findAccountOfRole,
  listAccountsOfRole,
} from './util/account-list.util';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ERole } from '../../common/enum/roles.enum';
import { PaginatedResult, escapeLike } from '../../common/util/pagination.util';
import {
  BRAND_LIST_FIELDS,
  BRAND_DETAIL_COLUMNS,
} from './constants/user-list.constants';
import { AuthEntity } from '../auth/entities/auth.entity';
import { AccountCacheService } from '../../security/account-cache.service';
import { SessionService } from '../../security/session.service';
import { BrandFilterDto } from './dto/brand-list.dto';
import { BrandListItem, BrandDetail } from './constants/user-list.constants';

@Injectable()
export class BrandListService {
  constructor(
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly accountCache: AccountCacheService,
    private readonly sessionService: SessionService,
  ) {}

  /** Danh sách brand, phân trang + lọc. */
  async findAll(
    query: BrandFilterDto,
  ): Promise<PaginatedResult<BrandListItem>> {
    query = validateListQuery(BrandFilterDto, query);
    assertCreatedAtRange(query);
    const address = query.address?.trim();

    return listAccountsOfRole(
      this.authRepository,
      ERole.BRAND,
      query,
      BRAND_LIST_FIELDS,
      (qb) => {
        if (!address) return;
        qb.leftJoin(
          'brand_profiles',
          'profile',
          'profile.account_id = account.id',
        ).andWhere('profile.address ILIKE :addr', {
          addr: `%${escapeLike(address)}%`,
        });
      },
    );
  }

  /** Chi tiết một brand. 404 nếu không có, 400 nếu account không phải brand. */
  async findBrandById(accountId: string): Promise<BrandDetail> {
    return findAccountOfRole(
      this.authRepository,
      accountId,
      ERole.BRAND,
      BRAND_DETAIL_COLUMNS,
    );
  }

  async remove(accountId: string): Promise<{ message: string }> {
    // Chặn xoá nhầm vai trò khác qua endpoint này.
    await findAccountOfRole(this.authRepository, accountId, ERole.BRAND);

    await this.authRepository.delete(accountId);
    // Xoá phiên TRƯỚC: phiên chết thì JwtStrategy chặn ngay, không phụ thuộc
    // cache có xoá được hay không.
    await this.sessionService.deleteAllByAccount(accountId);
    await this.accountCache.invalidate(accountId);
    return { message: 'Delete Brand account success' };
  }
}
