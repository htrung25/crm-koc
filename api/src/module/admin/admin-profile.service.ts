import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthEntity } from '../auth/entities/auth.entity';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { inspectFile } from '../../common/util/file-inspect.util';
import { definedOnly } from '../../common/util/object.util';
import { AdminUser } from './entities/admin-user.entity';
import { UpdateAdminProfileDto } from './dto/update-admin-profile.dto';
import { AdminProfileResponseDto } from './dto/admin-profile-response.dto';
import { AccountCacheService } from '../../security/account-cache.service';
import {
  StorageService,
  StorageStreamResult,
} from '../../infra/storage/storage.service';
import {
  ALLOWED_AVATAR_MIMES,
  MAX_AVATAR_SIZE_BYTES,
} from './constants/admin-profile.constants';

@Injectable()
export class AdminProfileService {
  constructor(
    @InjectRepository(AdminUser)
    private readonly adminRepository: Repository<AdminUser>,
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly accountCache: AccountCacheService,
    private readonly storageService: StorageService,
  ) {}

  async create(
    accountId: string,
    name: string | null,
    email: string,
  ): Promise<AdminUser> {
    await this.adminRepository.upsert(
      { accountId, name, email },
      { conflictPaths: ['accountId'] },
    );
    return this.adminRepository.findOneByOrFail({ accountId });
  }

  private static readonly PROFILE_COLUMNS = {
    accountId: true,
    name: true,
    email: true,
    avatarUrl: true,
    timezone: true,
    updatedAt: true,
  } as const;

  async findByAccountId(
    accountId: string,
  ): Promise<AdminProfileResponseDto | null> {
    return this.adminRepository.findOne({
      where: { accountId },
      select: AdminProfileService.PROFILE_COLUMNS,
    });
  }

  async update(
    accountId: string,
    dto: UpdateAdminProfileDto,
  ): Promise<AdminProfileResponseDto> {
    const profile = await this.adminRepository.findOneBy({ accountId });
    if (!profile) {
      throw new NotFoundException('profile not found');
    }

    const { email: _email, ...fields } = dto;
    const patch: Partial<AdminUser> = definedOnly(fields);
    Object.assign(profile, patch);

    let emailChanged = false;
    try {
      if (dto.email !== undefined) {
        const email = dto.email.trim().toLowerCase();
        emailChanged = profile.email !== email;
        profile.email = email;
        // accounts mới là nguồn gốc của email (UNIQUE nằm ở bảng đó).
        await this.authRepository.update({ id: accountId }, { email });
      }

      await this.adminRepository.save(profile);
    } catch (error) {
      if (uniqueViolationOf(error) !== null) {
        throw new ConflictException('email already exists');
      }
      throw error;
    }

    if (emailChanged) {
      await this.accountCache.invalidate(accountId);
    }

    return this.adminRepository.findOneOrFail({
      where: { accountId },
      select: AdminProfileService.PROFILE_COLUMNS,
    });
  }

  async uploadAvatar(
    accountId: string,
    buffer: Buffer,
  ): Promise<AdminProfileResponseDto> {
    const { mimeType } = await inspectFile(
      buffer,
      MAX_AVATAR_SIZE_BYTES,
      ALLOWED_AVATAR_MIMES,
    );
    const ext = mimeType.split('/')[1];
    const key = `${this.storageService.generateKey('avatars/admin/')}.${ext}`;

    await this.storageService.put(key, buffer, mimeType);

    const profile = await this.adminRepository.findOneBy({ accountId });
    if (!profile) {
      throw new NotFoundException('profile not found');
    }

    // Dọn dẹp avatar cũ trên R2 nếu là ảnh trước đó tải lên
    if (profile.avatarUrl) {
      const match = profile.avatarUrl.match(/key=([^&]+)/);
      if (match && match[1]) {
        const oldKey = decodeURIComponent(match[1]);
        if (oldKey.startsWith('avatars/admin/')) {
          await this.storageService.remove(oldKey).catch(() => null);
        }
      }
    }

    const avatarUrl = `/api/admin/profile/avatar?key=${encodeURIComponent(key)}`;
    profile.avatarUrl = avatarUrl;
    await this.adminRepository.save(profile);

    return this.adminRepository.findOneOrFail({
      where: { accountId },
      select: AdminProfileService.PROFILE_COLUMNS,
    });
  }

  async getAvatarStream(key: string): Promise<StorageStreamResult> {
    if (!key || !key.startsWith('avatars/admin/') || key.includes('..')) {
      throw new BadRequestException('invalid avatar key');
    }
    return this.storageService.getStream(key);
  }
}
