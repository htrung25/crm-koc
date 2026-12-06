import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SocialOAuthCallbackDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  @ApiProperty({ description: 'Authorization code returned by the platform' })
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @ApiProperty({ description: 'State value from the outgoing redirect' })
  state!: string;
}
