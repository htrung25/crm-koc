import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { EWithdrawalStatus } from '../../../common/enum/payment.enum';

export class AdminWithdrawalFilterDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsEnum(EWithdrawalStatus)
  @ApiPropertyOptional({
    enum: EWithdrawalStatus,
    enumName: 'EWithdrawalStatus',
    description: 'Omit to get the open queue (pending + processing)',
  })
  status?: EWithdrawalStatus;

  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({ format: 'uuid' })
  accountId?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @ApiPropertyOptional({ example: '2026-01-01', format: 'date' })
  createdFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @ApiPropertyOptional({ example: '2026-12-31', format: 'date' })
  createdTo?: string;
}

export class CompleteWithdrawalDto {
  /** Khớp varchar(128) của withdrawals.bank_transaction_id. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @ApiProperty({
    maxLength: 128,
    description: 'Bank reference of the transfer, unique across withdrawals',
  })
  bankTransactionId: string;
}

export class RejectWithdrawalDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @ApiProperty({
    maxLength: 1000,
    description: 'Shown to the user in the rejection email',
  })
  rejectReason: string;
}

export class FailWithdrawalDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @ApiProperty({
    maxLength: 1000,
    description: 'What the bank returned (wrong account number, ...)',
  })
  adminNote: string;
}
