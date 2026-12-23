import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class ApplyCampaignDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @ApiProperty({
    minimum: 1,
    example: 1000000,
    description: 'cashUnitPrice currently shown to the creator',
  })
  expectedCashUnitPrice: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({
    maxLength: 2000,
    description: 'Introduction message to the brand',
  })
  message?: string;
}
