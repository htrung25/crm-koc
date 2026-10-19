import { ApiProperty } from '@nestjs/swagger';

export class CampaignSubmittedResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Review submission to use for the admin decision',
  })
  submissionId!: string;

  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Always PENDING_APPROVAL (2)' })
  status!: number;

  @ApiProperty()
  version!: number;

  @ApiProperty({ description: 'Which review round this campaign is on' })
  revisionNumber!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt!: Date | null;
}
