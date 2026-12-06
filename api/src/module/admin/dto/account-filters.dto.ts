import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { EAccountStatus } from '../../../common/enum/account-statuses.enum';
import { ESortField, ESortOrder } from '../../../common/enum/sort-fields.enum';
import { ACCOUNT_SORT_FIELDS } from '../constants/user-list.constants';
import type { AccountSortField } from '../types/admin.types';

export class AccountFilterDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @ApiPropertyOptional({
    description: 'Search by name or email, case-insensitive',
  })
  search?: string;

  @IsOptional()
  // query string luôn là chuỗi: '2' phải thành 2 thì @IsEnum mới pass
  @Type(() => Number)
  @IsEnum(EAccountStatus, {
    message:
      'status must be 1 (pending), 2 (active), 3 (suspended), 4 (banned) or 5 (deleted)',
  })
  @ApiPropertyOptional({ enum: EAccountStatus, enumName: 'EAccountStatus' })
  status?: EAccountStatus;

  @IsOptional()
  @IsIn(ACCOUNT_SORT_FIELDS, {
    message: 'sortBy must be createdAt, updatedAt, name, email or status',
  })
  @ApiPropertyOptional({
    enum: ACCOUNT_SORT_FIELDS,
    default: ESortField.CREATED_AT,
  })
  sortBy?: AccountSortField;

  @IsOptional()
  @IsEnum(ESortOrder, { message: 'sortOrder must be ASC or DESC' })
  @ApiPropertyOptional({
    enum: ESortOrder,
    enumName: 'ESortOrder',
    default: ESortOrder.DESC,
  })
  sortOrder?: ESortOrder;

  // Transform vì query string luôn là 'true'/'false' dạng chuỗi
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  @ApiPropertyOptional({
    type: Boolean,
    description: 'true = email verified, false = not verified',
  })
  emailVerified?: boolean;

  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'createdFrom must be an ISO date string' },
  )
  @ApiPropertyOptional({ example: '2026-01-01', format: 'date' })
  createdFrom?: string;

  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'createdTo must be an ISO date string' },
  )
  @ApiPropertyOptional({ example: '2026-12-31', format: 'date' })
  createdTo?: string;
}
