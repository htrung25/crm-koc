import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ECollaborationStatus } from '../../../common/enum/collaboration-status.enum';
import { COLLABORATION_STATUS_MESSAGE } from '../constants/collaboration.constants';

export class UpdateCollaborationStatusDto {
  @IsEnum(ECollaborationStatus, { message: COLLABORATION_STATUS_MESSAGE })
  @ApiProperty({
    enum: ECollaborationStatus,
    enumName: 'ECollaborationStatus',
  })
  status: ECollaborationStatus;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  @ApiPropertyOptional({
    maxLength: 1000,
    description: 'Required when opening a dispute (status 6)',
  })
  reason?: string;
}
