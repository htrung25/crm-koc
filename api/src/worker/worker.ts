import { initializeTransactionalContext } from 'typeorm-transactional';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JsonLogger } from '../common/logger/json.logger';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  // Giống main.ts: phải chạy TRƯỚC khi tạo app, nếu không @Transactional() mất
  // context.
  initializeTransactionalContext();

  const isProduction = process.env.NODE_ENV === 'production';
  const app = await NestFactory.create(WorkerModule, {
    logger: isProduction
      ? new JsonLogger({ logLevels: ['log', 'error', 'warn'] })
      : ['log', 'error', 'warn'],
  });

  // KHÔNG bỏ dòng này. BullExplorer.onApplicationShutdown() là chỗ duy nhất
  // gọi worker.close() để chờ job đang chạy xong; thiếu hook thì SIGTERM cắt
  // ngang job và toàn bộ graceful drain là số không.
  app.enableShutdownHooks();

  // Cổng riêng để chạy cạnh API trên cùng máy. Container worker đặt PORT
  // trùng giá trị này vì HEALTHCHECK của image probe theo PORT.
  const port = app.get(ConfigService).get<number>('WORKER_PORT', 3031);
  await app.listen(port, '0.0.0.0');
}
void bootstrap();
