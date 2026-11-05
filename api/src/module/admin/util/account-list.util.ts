import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FindOptionsSelect, Repository, SelectQueryBuilder } from 'typeorm';
import { AuthEntity } from '../../auth/entities/auth.entity';
import { AccountFilterDto } from '../dto/account-filters.dto';
import { ERole } from '../../../common/enum/roles.enum';
import { ESortField, ESortOrder } from '../../../common/enum/sort-fields.enum';
import {
  escapeLike,
  paginate,
  PaginatedResult,
} from '../../../common/util/pagination.util';
import {
  applyCreatedAtRange,
  applyEqualityFilters,
} from '../../../common/util/list-query.util';

/** Shared account predicates; callers retain their role scope and profile joins. */
export function applyAccountListFilters(
  qb: SelectQueryBuilder<AuthEntity>,
  query: AccountFilterDto,
): void {
  const search = query.search?.trim();
  if (search) {
    qb.andWhere('(account.name ILIKE :s OR account.email ILIKE :s)', {
      s: `%${escapeLike(search)}%`,
    });
  }
  applyEqualityFilters(qb, 'account', { status: query.status });
  if (query.emailVerified !== undefined) {
    qb.andWhere(
      query.emailVerified
        ? 'account.emailVerifiedAt IS NOT NULL'
        : 'account.emailVerifiedAt IS NULL',
    );
  }
  applyCreatedAtRange(qb, 'account', query);
}

/** Danh sách account một role. `fields` bỏ trống = lấy mọi cột; `extend` gắn join/lọc riêng. */
export function listAccountsOfRole(
  repository: Repository<AuthEntity>,
  role: ERole,
  query: AccountFilterDto,
  fields?: readonly string[],
  extend?: (qb: SelectQueryBuilder<AuthEntity>) => void,
): Promise<PaginatedResult<AuthEntity>> {
  const qb = repository
    .createQueryBuilder('account')
    .where('account.accountRole = :role', { role });
  if (fields) qb.select(fields.map((f) => `account.${f}`));

  applyAccountListFilters(qb, query);
  extend?.(qb);

  qb.orderBy(
    `account.${query.sortBy ?? ESortField.CREATED_AT}`,
    query.sortOrder ?? ESortOrder.DESC,
  );
  // khoá thứ tự bằng id để phân trang ổn định khi trùng giá trị sort
  qb.addOrderBy('account.id', ESortOrder.ASC);
  return paginate(qb, query);
}

/** 404 nếu không có, 400 nếu account không mang role này. */
export async function findAccountOfRole(
  repository: Repository<AuthEntity>,
  id: string,
  role: ERole,
  select?: FindOptionsSelect<AuthEntity>,
): Promise<AuthEntity> {
  const account = await repository.findOne({ where: { id }, select });
  if (!account) {
    throw new NotFoundException('account not found');
  }
  if (account.accountRole !== role) {
    const article = role === ERole.ADMIN ? 'an' : 'a';
    throw new BadRequestException(`account is not ${article} ${role}`);
  }
  return account;
}
