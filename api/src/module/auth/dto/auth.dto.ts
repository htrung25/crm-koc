import { ApiProperty } from '@nestjs/swagger';
import { ERole } from '../../../common/enum/roles.enum';
import { EAccountStatus } from '../../../common/enum/account-statuses.enum';

/** Account tóm tắt kèm theo token khi login — không bao giờ chứa password. */
export class AuthDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'email' })
  email: string;

  @ApiProperty({ maxLength: 255 })
  name: string;

  /** null = đăng nhập bằng Google nhưng chưa chọn vai trò qua PATCH /auth/me. */
  @ApiProperty({ enum: ERole, enumName: 'ERole', nullable: true })
  accountRole: ERole | null;

  @ApiProperty({ enum: EAccountStatus, enumName: 'EAccountStatus' })
  status: EAccountStatus;
}

/** Account đầy đủ trả về sau khi register. */
export class RegisterResponseDto extends AuthDto {
  // name đã có ở AuthDto, khai lại sẽ đè base property

  @ApiProperty({ nullable: true, type: String })
  phone: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  emailVerifiedAt: Date | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  phoneVerifiedAt: Date | null;

  @ApiProperty({ nullable: true, type: String })
  statusReason: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt: Date;
}

export class LoginResponseDto {
  @ApiProperty({
    description: 'Short-lived (15 minutes), used for regular requests',
  })
  accessToken: string;

  @ApiProperty({
    description:
      'Used to get a new token pair via POST /refresh. Rotated on every use.',
  })
  refreshToken: string;

  @ApiProperty({ type: AuthDto })
  account: AuthDto;
}
