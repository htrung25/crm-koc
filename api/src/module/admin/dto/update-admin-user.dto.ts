import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { EAccountStatus } from '../../../common/enum/account-statuses.enum';
import { ASSIGNABLE_ACCOUNT_STATUSES } from '../../../common/constants/account.constants';
export class UpdateAdminUserDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @ApiPropertyOptional({ example: 'John Doe', maxLength: 255 })
  name?: string;

  @IsOptional()
  @IsEmail()
  @ApiPropertyOptional({ example: 'admin@gmail.com', format: 'email' })
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 20 })
  phone?: string | null;

  @IsOptional()
  @IsIn(ASSIGNABLE_ACCOUNT_STATUSES, {
    message:
      'status must be 1 (pending), 2 (active), 3 (suspended) or 4 (banned)',
  })
  @ApiPropertyOptional({ enum: ASSIGNABLE_ACCOUNT_STATUSES })
  status?: EAccountStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @ApiPropertyOptional({
    example: 'Spamming campaigns',
    description: 'Shown to the account owner when they are blocked',
  })
  statusReason?: string | null;

  // Ghi đè toàn bộ, không phải thêm vào. Chuỗi rỗng = cho phép mọi IP.
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({
    example: '203.0.113.1,10.0.0.0/24',
    maxLength: 2000,
    description:
      'CSV of IPs/CIDRs. Replaces the whole list. Empty = allow any IP.',
  })
  ipWhitelist?: string;

  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({
    default: false,
    description: 'Skip the self-lockout check when editing your own whitelist.',
  })
  acknowledgeSelfLockout?: boolean;
}
