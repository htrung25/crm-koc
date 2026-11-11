import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ECollaborationStatus } from '../../../common/enum/collaboration-status.enum';
import { DISPUTE_RESOLUTIONS } from '../../collaboration/constants/collaboration.constants';

export class ResolveDisputeDto {
  @IsIn(DISPUTE_RESOLUTIONS, {
    message: `status must be one of: ${DISPUTE_RESOLUTIONS.join(', ')}`,
  })
  @ApiProperty({
    enum: DISPUTE_RESOLUTIONS,
    description:
      '4 = Creator wins (payment issued), 5 = Brand wins (release of deliverables), 2 = return to Creator for revisions',
  })
  status: ECollaborationStatus;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @ApiProperty({
    maxLength: 1000,
    description:
      'Reason for resolution, shown to brand and creator as resolutionNote',
  })
  note: string;
}
