import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { AuthEntity } from '../module/auth/entities/auth.entity';
import { ChangePasswordDto } from '../common/dto/change-password.dto';
import { BCRYPT_ROUNDS } from '../common/util/account.util';
import { SessionService } from './session.service';

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  constructor(
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly sessionService: SessionService,
  ) {}

  async change(
    accountId: string,
    dto: ChangePasswordDto,
    currentSessionId?: string,
  ): Promise<{ message: string }> {
    const { oldPassword, newPassword } = dto;

    // password khai select: false nên phải chỉ định tường minh.
    const account = await this.authRepository.findOne({
      where: { id: accountId },
      select: { id: true, password: true },
    });
    if (!account) {
      throw new NotFoundException('account not found');
    }

    // Tài khoản chỉ đăng nhập bằng Google thì chưa có mật khẩu để đối chiếu.
    if (account.password === null) {
      throw new BadRequestException('account has no password set');
    }

    // 401 chứ không phải 404: tài khoản có tồn tại, chỉ là xác thực lại sai.
    if (!(await bcrypt.compare(oldPassword, account.password))) {
      throw new UnauthorizedException('current password is incorrect');
    }
    if (await bcrypt.compare(newPassword, account.password)) {
      throw new BadRequestException(
        'new password must differ from the current one',
      );
    }

    await this.authRepository.update(accountId, {
      password: await bcrypt.hash(newPassword, BCRYPT_ROUNDS),
    });

    // Đổi mật khẩu thường vì nghi bị chiếm tài khoản: huỷ mọi phiên khác, giữ
    // phiên đang gọi để người dùng không tự đăng xuất mình.
    const revoked = await this.sessionService.deleteAllByAccount(
      accountId,
      currentSessionId,
    );
    this.logger.warn(
      `Account ${accountId} đổi mật khẩu, huỷ ${revoked} phiên khác`,
    );

    return { message: 'Password changed successfully.' };
  }
}
