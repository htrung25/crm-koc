import { ApiProperty } from '@nestjs/swagger';
import { ECampaignStatus } from '../../../common/enum/campaign.enum';
import { CampaignDeliverable } from '../entities/campaign-deliverable.entity';

export class CampaignIssueItemDto {
  @ApiProperty({ example: 'minDate' })
  code!: string;

  @ApiProperty({ example: 'deliverables[0].publishDeadline' })
  fieldPath!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ required: false, type: Object })
  metadata?: Record<string, unknown>;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Wizard step holding this field, null when none',
  })
  wizardStep!: number | null;
}

export class CampaignValidationErrorDto {
  @ApiProperty({ example: 400 })
  statusCode!: number;

  @ApiProperty({ example: -1 })
  businessCode!: number;

  @ApiProperty({ example: 'Bad Request' })
  error!: string;

  @ApiProperty({
    type: [String],
    description: 'Flat messages, same shape as endpoints outside campaign',
  })
  message!: string[];

  @ApiProperty({
    type: [CampaignIssueItemDto],
    required: false,
    description:
      'One item per failed DTO constraint (code = constraint name); ' +
      'absent on other 400 errors',
  })
  errors?: CampaignIssueItemDto[];

  @ApiProperty()
  path!: string;

  @ApiProperty()
  timestamp!: string;
}

export class CampaignDeliverablesResponseDto {
  @ApiProperty({
    type: [CampaignDeliverable],
    description: 'Saved list, ordered by position',
  })
  deliverables!: CampaignDeliverable[];

  @ApiProperty({ description: 'Campaign version after this write' })
  version!: number;

  @ApiProperty({
    type: [CampaignIssueItemDto],
    description: 'What is still missing before submit; never blocks saving',
  })
  warnings!: CampaignIssueItemDto[];
}

export class CampaignCreatedResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'CMP-9KN0CYKR', maxLength: 20 })
  code!: string;

  @ApiProperty({ enum: ECampaignStatus, description: 'Always DRAFT (1)' })
  status!: ECampaignStatus;

  @ApiProperty({
    description: 'Send back on every write to guard against lost updates',
  })
  version!: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Latest wizard step, null right after creation',
  })
  wizardStep!: number | null;
}
