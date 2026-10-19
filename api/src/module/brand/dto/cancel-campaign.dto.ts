import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

export class CancelCampaignDto {
  @ApiProperty({ minimum: 1, description: 'Version the client holds' })
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class CampaignCancelledResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Always CANCELLED (6)' })
  status!: number;

  @ApiProperty()
  version!: number;
}
