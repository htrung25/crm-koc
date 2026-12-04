import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  ECampaignRejectReason,
  EReviewDecision,
} from '../../../common/enum/campaign.enum';
import {
  CAMPAIGN_FEEDBACK_MAX_ITEMS,
  CAMPAIGN_FEEDBACK_MESSAGE_MAX_LENGTH,
  CAMPAIGN_FEEDBACK_PATH_PATTERN,
} from '../constants/campaign-review.constants';

export class CampaignApprovalChecklistDto {
  @ApiPropertyOptional({
    description: 'Explicit manual review of a restricted category',
  })
  @IsOptional()
  @IsBoolean()
  restrictedCategoryReviewed?: boolean;
}

export class CampaignFeedbackItemDto {
  @ApiProperty({
    example: 'deliverables[0].quantity',
    description:
      'Same path format as the review diff; must exist in the submitted snapshot',
  })
  @IsString()
  @Matches(CAMPAIGN_FEEDBACK_PATH_PATTERN)
  fieldPath!: string;

  @ApiProperty({ maxLength: CAMPAIGN_FEEDBACK_MESSAGE_MAX_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(CAMPAIGN_FEEDBACK_MESSAGE_MAX_LENGTH)
  message!: string;
}

export class CampaignDecisionDto {
  @ApiProperty({ enum: EReviewDecision })
  @IsEnum(EReviewDecision)
  decision!: EReviewDecision;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedCampaignVersion!: number;

  @ApiPropertyOptional({
    type: CampaignApprovalChecklistDto,
    description: 'approve only',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CampaignApprovalChecklistDto)
  checklistResult?: CampaignApprovalChecklistDto;

  @ApiPropertyOptional({
    enum: ECampaignRejectReason,
    description: 'Required for reject, not allowed otherwise',
  })
  @IsOptional()
  @IsEnum(ECampaignRejectReason)
  reasonCode?: ECampaignRejectReason;

  @ApiPropertyOptional({
    type: [CampaignFeedbackItemDto],
    description:
      'request_changes: at least one. reject: optional, required when reasonCode=other. Not allowed for approve',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CAMPAIGN_FEEDBACK_MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CampaignFeedbackItemDto)
  feedbackItems?: CampaignFeedbackItemDto[];
}

export class CampaignDecisionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  submissionId!: string;

  @ApiProperty()
  revisionNumber!: number;

  @ApiProperty({ enum: EReviewDecision })
  decision!: EReviewDecision;

  @ApiProperty({
    description: 'APPROVED (5), CHANGES_REQUESTED (3) or REJECTED (4)',
  })
  status!: number;

  @ApiProperty()
  version!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt!: Date | null;
}
