import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';
import {
  EReviewDecision,
  EReviewSubmissionStatus,
  ECampaignStatus,
} from '../../../common/enum/campaign.enum';

export class CampaignReviewDiffQueryDto {
  @ApiProperty({
    required: false,
    minimum: 1,
    description:
      'Earlier revision to compare with (< revisionNumber); defaults to revisionNumber - 1',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  against?: number;
}

export class CampaignReviewSubmissionItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  revisionNumber!: number;

  @ApiProperty()
  campaignVersion!: number;

  @ApiProperty({ enum: EReviewSubmissionStatus })
  status!: EReviewSubmissionStatus;

  @ApiProperty({ format: 'date-time' })
  submittedAt!: Date;

  @ApiProperty({ format: 'uuid' })
  submittedBy!: string;

  @ApiProperty({ enum: EReviewDecision, nullable: true })
  decision!: EReviewDecision | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  decidedBy!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  reasonCode!: string | null;
}

/** Thông tin không nằm trong snapshot: mã, trạng thái hiện tại, tên brand. */
export class CampaignReviewCampaignRefItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty({ enum: ECampaignStatus })
  status!: ECampaignStatus;

  @ApiProperty({ type: String, nullable: true })
  brandName!: string | null;
}

export class CampaignReviewPolicyValueItemDto {
  @ApiProperty({ type: String, nullable: true })
  atSubmission!: string | null;

  @ApiProperty({ type: String, nullable: true })
  current!: string | null;

  @ApiProperty({ description: 'atSubmission differs from current' })
  changed!: boolean;
}

export class CampaignReviewPolicyItemDto {
  @ApiProperty({ format: 'date-time' })
  capturedAt!: string;

  @ApiProperty({
    type: CampaignReviewPolicyValueItemDto,
    description: 'Cash floor (VND)',
  })
  cashFloor!: CampaignReviewPolicyValueItemDto;

  @ApiProperty({
    type: CampaignReviewPolicyValueItemDto,
    description: 'Config key the cash floor came from',
  })
  cashFloorSourceKey!: CampaignReviewPolicyValueItemDto;

  @ApiProperty({ type: CampaignReviewPolicyValueItemDto })
  categoryPolicy!: CampaignReviewPolicyValueItemDto;
}

export class CampaignReviewIssueItemDto {
  @ApiProperty({ example: 'CAMPAIGN_CASH_BELOW_FLOOR' })
  code!: string;

  @ApiProperty({ example: 'cashBudget' })
  fieldPath!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ required: false, type: Object })
  metadata?: Record<string, unknown>;
}

export class CampaignReviewDetailResponseDto {
  @ApiProperty({ type: CampaignReviewSubmissionItemDto })
  submission!: CampaignReviewSubmissionItemDto;

  @ApiProperty({ type: CampaignReviewCampaignRefItemDto })
  campaign!: CampaignReviewCampaignRefItemDto;

  @ApiProperty({
    type: Object,
    description: 'Content as submitted: { campaign, deliverables, assets }',
  })
  snapshot!: Record<string, unknown>;

  @ApiProperty({ type: CampaignReviewPolicyItemDto })
  policy!: CampaignReviewPolicyItemDto;

  @ApiProperty({
    type: [CampaignReviewIssueItemDto],
    description: 'Errors approve would return now; empty when approvable',
  })
  automatedChecks!: CampaignReviewIssueItemDto[];

  @ApiProperty({
    type: [String],
    example: ['restrictedCategoryReviewed'],
    description: 'checklistResult keys the reviewer must confirm',
  })
  manualChecks!: string[];

  @ApiProperty({ description: 'UI hint only; /decision enforces it' })
  isLatestRevision!: boolean;
}

export class CampaignReviewDiffItemDto {
  @ApiProperty({
    example: 'deliverables[1].publishDeadline',
    description:
      'Removed items: index in `against`; changed/added: index in this submission',
  })
  path!: string;

  @ApiProperty({ nullable: true, description: 'Any JSON value' })
  before!: unknown;

  @ApiProperty({ nullable: true, description: 'Any JSON value' })
  after!: unknown;
}
