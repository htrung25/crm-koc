import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { ECampaignStatus } from '../../../common/enum/campaign.enum';
import { ESortField, ESortOrder } from '../../../common/enum/sort-fields.enum';
import { CAMPAIGN_SORT_FIELDS } from '../constants/campaign.constants';
import type { CampaignSortField } from '../types/campaign.types';

export class CampaignFilterDto extends PaginationDto {
  // Bỏ trống = mọi trạng thái. Query string là chuỗi: '5' phải thành 5.
  @IsOptional()
  @Type(() => Number)
  @IsEnum(ECampaignStatus, { message: 'status must be one of 1–6' })
  @ApiPropertyOptional({ enum: ECampaignStatus, enumName: 'ECampaignStatus' })
  status?: ECampaignStatus;

  @IsOptional()
  @IsIn(CAMPAIGN_SORT_FIELDS as readonly string[], {
    message: `sortBy must be one of: ${CAMPAIGN_SORT_FIELDS.join(', ')}`,
  })
  @ApiPropertyOptional({
    enum: CAMPAIGN_SORT_FIELDS,
    default: ESortField.UPDATED_AT,
  })
  sortBy?: CampaignSortField;

  @IsOptional()
  @IsEnum(ESortOrder, { message: 'sortOrder must be ASC or DESC' })
  @ApiPropertyOptional({
    enum: ESortOrder,
    enumName: 'ESortOrder',
    default: ESortOrder.DESC,
  })
  sortOrder?: ESortOrder;
}
