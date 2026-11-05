import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ApplyCampaignDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({
    maxLength: 2000,
    description: 'Lời giới thiệu gửi brand',
  })
  message?: string;
}
