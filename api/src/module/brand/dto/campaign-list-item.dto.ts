import { ApiProperty } from '@nestjs/swagger';
import {
  ECampaignAction,
  ECampaignObjective,
  ECampaignStatus,
  ECompensationType,
} from '../../../common/enum/campaign.enum';

/** Một dòng trong danh sách campaign của brand. */
export class CampaignListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'CMP-9KN0CYKR' })
  code!: string;

  @ApiProperty({ enum: ECampaignStatus, enumName: 'ECampaignStatus' })
  status!: ECampaignStatus;

  @ApiProperty({ nullable: true, type: String })
  title!: string | null;

  @ApiProperty({ nullable: true, enum: ECampaignObjective })
  objective!: ECampaignObjective | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  categoryId!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  creatorCount!: number | null;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  applicationDeadline!: Date | null;

  @ApiProperty({ nullable: true, enum: ECompensationType })
  compensationType!: ECompensationType | null;

  /** bigint VND về dạng chuỗi để không mất chính xác. */
  @ApiProperty({ nullable: true, type: String, example: '3000000' })
  cashBudget!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({
    enum: ECampaignAction,
    enumName: 'ECampaignAction',
    isArray: true,
    description: 'UI hint only; every endpoint re-checks its own rules',
  })
  availableActions!: ECampaignAction[];
}
