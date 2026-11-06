import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthEntity } from '../auth/entities/auth.entity';
import { Transactional } from 'typeorm-transactional';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { AccountCacheService } from '../../security/account-cache.service';
import { BrandProfile } from './entities/brand-profile.entity';
import { UpdateBrandProfileDto } from './dto/update-brand-profile.dto';
import { BrandProfileResponseDto } from './dto/brand-profile-response.dto';

/** Tên constraint đúng như migration đặt; đổi tên ở đó phải sửa cả ở đây. */
const TAX_CODE_CONSTRAINT = 'UQ_brand_profiles_tax_code';

@Injectable()
export class BrandProfileService {
  constructor(
    @InjectRepository(BrandProfile)
    private readonly brandRepository: Repository<BrandProfile>,
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly accountCache: AccountCacheService,
  ) {}

  async create(
    accountId: string,
    name: string | null,
    email: string,
  ): Promise<BrandProfile> {
    return this.brandRepository.save(
      this.brandRepository.create({ accountId, brandName: name, email }),
    );
  }

  // Entity trả thẳng: 15 cột của brand_profiles khớp đúng BrandProfileResponseDto,
  // và quan hệ `account` không được load nên không lọt ra. Join `account` vào
  // thì phải lọc lại bằng select.
  async findByAccountId(
    accountId: string,
  ): Promise<BrandProfileResponseDto | null> {
    return this.brandRepository.findOneBy({ accountId });
  }

  async update(
    accountId: string,
    dto: UpdateBrandProfileDto,
  ): Promise<BrandProfileResponseDto> {
    const result = await this.updateInTransaction(accountId, dto);

    // updateInTransaction đã commit xong tại đây; không tạo cửa sổ cache miss
    // đọc lại email cũ khi transaction còn chưa hoàn tất.
    if (result.emailChanged) {
      await this.accountCache.invalidate(accountId);
    }

    return result.profile;
  }

  @Transactional()
  private async updateInTransaction(
    accountId: string,
    dto: UpdateBrandProfileDto,
  ): Promise<{
    profile: BrandProfileResponseDto;
    emailChanged: boolean;
  }> {
    const profile = await this.brandRepository.findOneBy({ accountId });
    if (!profile) {
      throw new NotFoundException('profile not found');
    }

    // undefined = client không gửi => giữ nguyên. null = chủ động xoá.
    // email tách riêng vì phải chuẩn hoá và ghi thêm sang accounts.
    const { email: _email, ...fields } = dto;
    Object.assign(
      profile,
      Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ),
    );

    let emailChanged = false;
    try {
      if (dto.email !== undefined) {
        const email = dto.email.trim().toLowerCase();
        emailChanged = profile.email !== email;
        profile.email = email;
        // accounts mới là nguồn gốc của email (UNIQUE nằm ở bảng đó).
        await this.authRepository.update({ id: accountId }, { email });
      }

      const saved = await this.brandRepository.save(profile);
      return { profile: saved, emailChanged };
    } catch (error) {
      const constraint = uniqueViolationOf(error);
      if (constraint === TAX_CODE_CONSTRAINT) {
        throw new ConflictException('tax code already exists');
      }
      if (constraint !== null) {
        throw new ConflictException('email already exists');
      }
      throw error;
    }
  }
}
