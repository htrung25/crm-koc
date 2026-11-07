import { Injectable } from '@nestjs/common';
import { redisKeys } from '../infra/redis/redis.module';
import { RedisCacheService } from '../infra/redis/redis-cache.service';
import { AuthenticatedAccount } from '../module/auth/types/authenticated.types';

/** TTL ngắn: cache chỉ để giảm tải DB, không phải nguồn dữ liệu chính. */
const ACCOUNT_TTL_SECONDS = 300;

@Injectable()
export class AccountCacheService {
  constructor(private readonly redisCache: RedisCacheService) {}

  /** Redis hỏng thì trả null để caller rơi về DB, không làm chết request. */
  async get(id: string): Promise<AuthenticatedAccount | null> {
    const parsed = await this.redisCache.getJson<AuthenticatedAccount>(
      redisKeys.account(id),
    );
    if (!parsed) return null;

    // JSON.parse trả string cho các cột ngày => khôi phục lại Date
    parsed.createdAt = new Date(parsed.createdAt);
    parsed.updatedAt = new Date(parsed.updatedAt);
    return parsed;
  }

  async set(account: AuthenticatedAccount): Promise<void> {
    await this.redisCache.setJson(
      redisKeys.account(account.id),
      account,
      ACCOUNT_TTL_SECONDS,
    );
  }

  async invalidate(id: string): Promise<void> {
    await this.redisCache.del([redisKeys.account(id)]);
  }
}
