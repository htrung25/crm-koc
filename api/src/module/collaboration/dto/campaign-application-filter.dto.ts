import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsOptional } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { ECampaignApplicationStatus } from '../../../common/enum/campaign-application.enum';
import { APPLICATION_STATUS_MESSAGE } from '../constants/campaign-application.constants';

export class CampaignApplicationFilterDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsEnum(ECampaignApplicationStatus, { message: APPLICATION_STATUS_MESSAGE })
  @ApiPropertyOptional({
    enum: ECampaignApplicationStatus,
    enumName: 'ECampaignApplicationStatus',
  })
  status?: ECampaignApplicationStatus;
}
