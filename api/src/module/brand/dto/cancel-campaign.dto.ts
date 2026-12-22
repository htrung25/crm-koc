import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ECampaignCancelReason } from '../../../common/enum/campaign.enum';
import { CAMPAIGN_CANCEL_NOTE_MAX_LENGTH } from '../constants/campaign.constants';
import { CampaignVersionDto } from './campaign-version.dto';

export class CancelCampaignDto extends CampaignVersionDto {
  @ApiProperty({
    enum: ECampaignCancelReason,
    enumName: 'ECampaignCancelReason',
  })
  @IsEnum(ECampaignCancelReason)
  reasonCode!: ECampaignCancelReason;

  @ApiPropertyOptional({
    maxLength: CAMPAIGN_CANCEL_NOTE_MAX_LENGTH,
    description: 'Free-text detail, required when reasonCode is other',
  })
  @ValidateIf(
    (dto: CancelCampaignDto) =>
      dto.reasonCode === ECampaignCancelReason.OTHER || dto.note !== undefined,
  )
  @IsString()
  @Matches(/\S/, { message: 'note must not be blank' })
  @MaxLength(CAMPAIGN_CANCEL_NOTE_MAX_LENGTH)
  note?: string;
}
