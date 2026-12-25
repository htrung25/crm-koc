import { ApiProperty } from '@nestjs/swagger';
import {
  ECampaignApplicationRejectReason,
  ECampaignApplicationStatus,
} from '../../../common/enum/campaign-application.enum';
import {
  ECampaignObjective,
  ECompensationType,
} from '../../../common/enum/campaign.enum';
import { ESocialPlatform } from '../../../common/enum/social-platform.enum';

export class CampaignApplicationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  campaignId: string;

  @ApiProperty({ format: 'uuid' })
  creatorId: string;

  @ApiProperty({
    enum: ECampaignApplicationStatus,
    enumName: 'ECampaignApplicationStatus',
  })
  status: ECampaignApplicationStatus;

  @ApiProperty({ nullable: true, type: String })
  message: string | null;

  @ApiProperty({
    nullable: true,
    enum: ECampaignApplicationRejectReason,
    enumName: 'ECampaignApplicationRejectReason',
  })
  rejectReason: ECampaignApplicationRejectReason | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Note from the brand when rejecting',
  })
  rejectNote: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'ACTIVE collaboration created when the brand approves',
  })
  collaborationId: string | null;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  decidedAt: Date | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;
}

export class CampaignSlotsDto {
  @ApiProperty({ example: 3, description: 'creator_count' })
  total: number;

  @ApiProperty({
    example: 2,
    description:
      'Non-CANCELLED collaborations (pending invitations + approved applications)',
  })
  taken: number;

  @ApiProperty({
    example: 1,
    description:
      '0 means the FE blocks the apply page; already accounts for free escrow',
  })
  remaining: number;
}

export class OpenCampaignItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'CMP-9KN0CYKR' })
  code: string;

  @ApiProperty({ nullable: true, type: String })
  title: string | null;

  @ApiProperty({ nullable: true, enum: ECampaignObjective })
  objective: ECampaignObjective | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  categoryId: string | null;

  @ApiProperty({ nullable: true, type: Number })
  creatorCount: number | null;

  @ApiProperty({ enum: ESocialPlatform, isArray: true })
  creatorPlatforms: ESocialPlatform[];

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  recruitingStartAt: Date | null;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  applicationDeadline: Date | null;

  @ApiProperty({ nullable: true, enum: ECompensationType })
  compensationType: ECompensationType | null;

  @ApiProperty({ nullable: true, type: String, example: '1000000' })
  cashUnitPrice: string | null;

  @ApiProperty({ nullable: true, type: String })
  brandName: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'First product image; download it via /creator/campaigns/:id/product-images/:assetId',
  })
  coverImageId: string | null;

  @ApiProperty({ type: CampaignSlotsDto })
  slots: CampaignSlotsDto;
}
