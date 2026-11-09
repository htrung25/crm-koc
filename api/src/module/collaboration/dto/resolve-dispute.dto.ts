import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ECollaborationStatus } from '../../../common/enum/collaboration-status.enum';
import { DISPUTE_RESOLUTIONS } from '../constants/collaboration.constants';

export class ResolveDisputeDto {
  @IsIn(DISPUTE_RESOLUTIONS, {
    message: `status must be one of: ${DISPUTE_RESOLUTIONS.join(', ')}`,
  })
  @ApiProperty({
    enum: DISPUTE_RESOLUTIONS,
    description:
      '4 = creator thắng (trả tiền), 5 = brand thắng (nhả suất), 2 = trả bài cho creator làm lại',
  })
  status: ECollaborationStatus;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @ApiProperty({ maxLength: 1000, description: 'Lý do phán quyết, ghi audit' })
  note: string;
}
