import {
  Global,
  Inject,
  Logger,
  Module,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createClient } from 'redis';
import type { RedisClientType } from 'redis';
import { loadAuthRedisFunctions } from './redis-functions';
import { RedisCacheService } from './redis-cache.service';
import { REDIS_CLIENT } from '../../common/constants/redis.constants';

// Giữ đường import cũ cho các file đang import REDIS_CLIENT từ đây.
export { REDIS_CLIENT };

/** Prefix key tập trung một chỗ để tránh gõ nhầm rải rác trong code. */
export const redisKeys = {
  account: (id: string) => `account:${id}`,
  campaignIdempotency: (brandId: string, key: string) =>
    `campaign:idem:${brandId}:${key}`,
};

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: async (config: ConfigService): Promise<RedisClientType> => {
        const logger = new Logger('Redis');
        const client: RedisClientType = createClient({
          socket: {
            host: config.get<string>('REDIS_HOST', 'localhost'),
            port: Number(config.get('REDIS_PORT', 6379)),
          },
          password: config.get<string>('REDIS_PASSWORD') || undefined,
          database: Number(config.get('REDIS_DB', 0)),
        });

        // node-redis ném unhandled error nếu không có listener 'error'
        client.on('error', (err: Error) =>
          logger.error(`Redis error: ${err.message}`),
        );

        await client.connect();
        try {
          await loadAuthRedisFunctions(client);
        } catch (error) {
          // Failed startup must not leave a reconnecting Redis socket alive.
          client.destroy();
          throw error;
        }
        logger.log('Redis connected');

        return client;
      },
    },
    RedisCacheService,
  ],
  exports: [REDIS_CLIENT, RedisCacheService],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS_CLIENT) private readonly client: RedisClientType) {}

  // socket vẫn mở sau khi app đóng => process không thoát nếu không quit
  async onModuleDestroy() {
    await this.client.quit();
  }
}
