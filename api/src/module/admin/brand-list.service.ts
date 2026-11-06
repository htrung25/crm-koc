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
import { AccountDeletionService } from '../auth/account-deletion.service';
import { BrandFilterDto } from './dto/brand-list.dto';
import { BrandListItem, BrandDetail } from './constants/user-list.constants';

@Injectable()
export class BrandListService {
  constructor(
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly accountDeletionService: AccountDeletionService,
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
    await this.accountDeletionService.softDelete(
      accountId,
      ERole.BRAND,
      'deleted by admin',
    );
    return { message: 'Delete Brand account success' };
  }
}
