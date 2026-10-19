import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

export class CampaignVersionDto {
  @ApiProperty({ minimum: 1, description: 'Version the client holds' })
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class CampaignTransitionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Status after the transition' })
  status!: number;

  @ApiProperty()
  version!: number;
}
