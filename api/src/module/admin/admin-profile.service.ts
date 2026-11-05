import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { inspectFile } from '../../common/util/file-inspect.util';
import { definedOnly } from '../../common/util/object.util';
import { AdminUser } from './entities/admin-user.entity';
import { UpdateAdminProfileDto } from './dto/update-admin-profile.dto';
import { AdminProfileResponseDto } from './dto/admin-profile-response.dto';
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
    // Chỉ ghi admin_users: email không nằm trong DTO nên accounts không đổi.
    const profile = await this.adminRepository.findOneByOrFail({ accountId });
    const patch: Partial<AdminUser> = definedOnly(dto);
    Object.assign(profile, patch);
    await this.adminRepository.save(profile);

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

    const profile = await this.adminRepository.findOneByOrFail({ accountId });

    // Dọn dẹp avatar cũ trên R2 nếu là ảnh trước đó tải lên
    const match = profile.avatarUrl?.match(/key=([^&]+)/);
    const oldKey = match && decodeURIComponent(match[1]);
    if (oldKey?.startsWith('avatars/admin/')) {
      await this.storageService.remove(oldKey).catch(() => null);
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
