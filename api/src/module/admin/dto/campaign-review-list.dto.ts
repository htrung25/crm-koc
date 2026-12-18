import { ApiProperty } from '@nestjs/swagger';
import { ECategoryPolicy } from '../../../common/enum/campaign.enum';

export class CampaignReviewBrandItemDto {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({ type: String, nullable: true })
  brandName!: string | null;
}

export class CampaignReviewCategoryItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    enum: ECategoryPolicy,
    description: 'Current category policy, the one approve checks',
  })
  policy!: ECategoryPolicy;
}

export class CampaignReviewCampaignItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  creatorCount!: number | null;

  @ApiProperty({ type: String, nullable: true, example: '3000000' })
  cashBudget!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  applicationDeadline!: Date | null;

  @ApiProperty({ type: CampaignReviewBrandItemDto })
  brand!: CampaignReviewBrandItemDto;

  @ApiProperty({ type: CampaignReviewCategoryItemDto, nullable: true })
  category!: CampaignReviewCategoryItemDto | null;
}

export class CampaignReviewItemDto {
  @ApiProperty({ format: 'uuid', description: 'Submission id for /decision' })
  id!: string;

  @ApiProperty({ description: 'Review round of this campaign, from 1' })
  revisionNumber!: number;

  @ApiProperty({ description: 'Pass as expectedCampaignVersion on decision' })
  campaignVersion!: number;

  @ApiProperty({ format: 'date-time' })
  submittedAt!: Date;

  @ApiProperty({ type: CampaignReviewCampaignItemDto })
  campaign!: CampaignReviewCampaignItemDto;
}
