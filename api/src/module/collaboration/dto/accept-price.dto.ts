import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class AcceptPriceDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @ApiProperty({
    minimum: 1,
    example: 2000000,
    description: 'Proposed price currently shown to the user',
  })
  expectedPrice: number;
}
