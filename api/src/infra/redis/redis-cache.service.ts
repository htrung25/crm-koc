import { Inject, Injectable, Logger } from '@nestjs/common';
import type { RedisClientType } from 'redis';
import { REDIS_CLIENT } from '../../common/constants/redis.constants';

/**
 * Cache-aside cho dữ liệu dựng lại được từ DB: Redis lỗi thì bỏ qua cache,
 * không chặn request. OTP, session, throttle, idempotency phải chặn khi Redis
 * lỗi nên inject thẳng REDIS_CLIENT, không dùng service này.
 */
@Injectable()
export class RedisCacheService {
  private readonly logger = new Logger(RedisCacheService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: RedisClientType) {}

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(key);
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch (error) {
      this.logger.warn(
        `cache get failed key=${key}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  async setJson(
    key: string,
    value: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), { EX: ttlSeconds });
    } catch (error) {
      this.logger.warn(
        `cache set failed key=${key}: ${(error as Error).message}`,
      );
    }
  }

  /** Lỗi thì cache cũ sống thêm tối đa một TTL. */
  async del(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.redis.del(keys);
    } catch (error) {
      this.logger.warn(`cache del failed: ${(error as Error).message}`);
    }
  }

  /** Lỗi của loader (vd. NotFound) vẫn ném ra cho caller. */
  async getOrLoad<T>(
    key: string,
    ttlSeconds: number,
    load: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.getJson<T>(key);
    if (cached !== null) return cached;
    const value = await load();
    await this.setJson(key, value, ttlSeconds);
    return value;
  }
}
