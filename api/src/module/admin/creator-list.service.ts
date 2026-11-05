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
  CREATOR_LIST_FIELDS,
  CREATOR_DETAIL_COLUMNS,
} from './constants/user-list.constants';
import { AuthEntity } from '../auth/entities/auth.entity';
import { AccountCacheService } from '../../security/account-cache.service';
import { SessionService } from '../../security/session.service';
import { CreatorFilterDto } from './dto/creator-list.dto';
import {
  CreatorListItem,
  CreatorDetail,
} from './constants/user-list.constants';

@Injectable()
export class CreatorListService {
  constructor(
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly accountCache: AccountCacheService,
    private readonly sessionService: SessionService,
  ) {}

  /** Danh sách creator, phân trang + lọc. */
  async findAll(
    query: CreatorFilterDto,
  ): Promise<PaginatedResult<CreatorListItem>> {
    query = validateListQuery(CreatorFilterDto, query);
    assertCreatedAtRange(query);
    const address = query.address?.trim();

    return listAccountsOfRole(
      this.authRepository,
      ERole.CREATOR,
      query,
      CREATOR_LIST_FIELDS,
      (qb) => {
        if (!address && query.gender === undefined) return;
        qb.leftJoin(
          'creator_profiles',
          'profile',
          'profile.account_id = account.id',
        );
        if (address) {
          qb.andWhere('profile.address ILIKE :addr', {
            addr: `%${escapeLike(address)}%`,
          });
        }
        if (query.gender !== undefined) {
          // @Type(() => Number) + @IsEnum(GendersEnum) trong CreatorFilterDto
          // đã ép kiểu và chặn giá trị ngoài 1/2/3
          qb.andWhere('profile.gender = :gender', { gender: query.gender });
        }
      },
    );
  }

  /** Chi tiết một creator. 404 nếu không có, 400 nếu account không phải creator. */
  async findCreatorById(accountId: string): Promise<CreatorDetail> {
    return findAccountOfRole(
      this.authRepository,
      accountId,
      ERole.CREATOR,
      CREATOR_DETAIL_COLUMNS,
    );
  }

  async remove(accountId: string): Promise<{ message: string }> {
    // Chặn xoá nhầm vai trò khác qua endpoint này.
    await findAccountOfRole(this.authRepository, accountId, ERole.CREATOR);

    await this.authRepository.delete(accountId);
    // Xoá phiên TRƯỚC: phiên chết thì JwtStrategy chặn ngay, không phụ thuộc
    // cache có xoá được hay không.
    await this.sessionService.deleteAllByAccount(accountId);
    await this.accountCache.invalidate(accountId);
    return { message: 'Delete Creator account success' };
  }
}
