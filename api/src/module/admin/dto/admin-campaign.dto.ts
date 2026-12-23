import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import {
  ECampaignStatus,
  ECampaignSuspendReason,
} from '../../../common/enum/campaign.enum';
import { CAMPAIGN_SUSPEND_NOTE_MAX_LENGTH } from '../../brand/constants/campaign.constants';
import { CampaignVersionDto } from '../../brand/dto/campaign-version.dto';
import { CampaignReviewBrandItemDto } from './campaign-review-list.dto';

export class AdminCampaignFilterDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsEnum(ECampaignStatus)
  @ApiPropertyOptional({ enum: ECampaignStatus, enumName: 'ECampaignStatus' })
  status?: ECampaignStatus;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @ApiPropertyOptional({ description: 'Exact campaign code' })
  code?: string;
}

export class AdminCampaignItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ enum: ECampaignStatus, enumName: 'ECampaignStatus' })
  status!: ECampaignStatus;

  @ApiProperty({ description: 'Pass as expectedVersion on suspend/resume' })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  applicationDeadline!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  suspendedAt!: Date | null;

  @ApiProperty({
    enum: ECampaignSuspendReason,
    enumName: 'ECampaignSuspendReason',
    nullable: true,
  })
  suspendReasonCode!: ECampaignSuspendReason | null;

  @ApiProperty({ type: String, nullable: true })
  suspendNote!: string | null;

  @ApiProperty({ type: CampaignReviewBrandItemDto })
  brand!: CampaignReviewBrandItemDto;
}

export class ResumeCampaignDto extends CampaignVersionDto {
  @ApiPropertyOptional({
    maxLength: CAMPAIGN_SUSPEND_NOTE_MAX_LENGTH,
    description: 'Admin-only note, kept in the audit log',
  })
  @ValidateIf((dto: ResumeCampaignDto) => dto.internalNote !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'internalNote must not be blank' })
  @MaxLength(CAMPAIGN_SUSPEND_NOTE_MAX_LENGTH)
  internalNote?: string;
}

export class SuspendCampaignDto extends ResumeCampaignDto {
  @ApiProperty({
    enum: ECampaignSuspendReason,
    enumName: 'ECampaignSuspendReason',
  })
  @IsEnum(ECampaignSuspendReason)
  reasonCode!: ECampaignSuspendReason;

  @ApiPropertyOptional({
    maxLength: CAMPAIGN_SUSPEND_NOTE_MAX_LENGTH,
    description: 'Shown and emailed to the brand',
  })
  @ValidateIf((dto: SuspendCampaignDto) => dto.note !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'note must not be blank' })
  @MaxLength(CAMPAIGN_SUSPEND_NOTE_MAX_LENGTH)
  note?: string;
}
