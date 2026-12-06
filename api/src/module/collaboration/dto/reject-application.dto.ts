import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RejectApplicationDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @ApiPropertyOptional({
    maxLength: 1000,
    description: 'Rejection reason, visible to the creator',
  })
  rejectNote?: string;
}
