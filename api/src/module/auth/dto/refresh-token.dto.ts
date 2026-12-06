import { ApiProperty } from '@nestjs/swagger';
import { IsJWT, IsNotEmpty, IsString } from 'class-validator';

export class RefreshTokenDto {
  @IsString()
  @IsNotEmpty()
  // @IsJWT chỉ kiểm tra đúng 3 phần a.b.c — chữ ký và hạn do JwtAuthService lo.
  // Có nó thì chuỗi rác bị chặn ngay ở pipe, không phải đi tới tận Redis.
  @IsJWT()
  @ApiProperty({
    description: 'Refresh token received at login',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  refreshToken: string;
}

export class TokenPairResponseDto {
  @ApiProperty({ description: 'Short-lived, used for all regular requests' })
  accessToken: string;

  @ApiProperty({
    description:
      'New token; the old one is invalidated immediately. The client MUST replace the token it holds.',
  })
  refreshToken: string;
}
