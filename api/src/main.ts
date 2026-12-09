import { initializeTransactionalContext } from 'typeorm-transactional';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupSwagger } from './infra/swagger/swagger';
import { JsonLogger } from './common/logger/json.logger';
import { AppValidationPipe } from './common/pipes/app-validation.pipe';
import { DEVICE_ID_HEADER } from './common/util/device-binding.util';
import { requestContextMiddleware } from './common/util/request-context.util';
import { WITHDRAWAL_IDEMPOTENCY_HEADER } from './module/payment/constants/payment.constants';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';

async function bootstrap() {
  // Phải chạy TRƯỚC khi tạo app, nếu không @Transactional() sẽ không có context
  initializeTransactionalContext();

  // Production ghi JSON ra stdout để Docker json-file gom được; dev giữ log màu.
  const isProduction = process.env.NODE_ENV === 'production';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: isProduction
      ? new JsonLogger({ logLevels: ['log', 'error', 'warn'] })
      : ['log', 'error', 'warn'],
  });

  // Frontend Next gọi API thay cho trình duyệt nên IP thật nằm trong
  // X-Forwarded-For.
  app.set('trust proxy', 1);

  // Enable CORS
  const configService = app.get(ConfigService);
  const corsOrigin = configService.get<string>('CORS_ORIGIN', '*');
  const corsCredentials =
    configService.get<string>('CORS_CREDENTIALS', 'true') !== 'false';
  // '*' kèm credentials thành phản chiếu mọi origin: trang lạ gọi API được
  // bằng phiên của người dùng.
  if (isProduction && corsOrigin.includes('*')) {
    throw new Error('CORS_ORIGIN must list explicit origins in production');
  }

  app.enableCors({
    origin:
      corsOrigin === '*' ? true : corsOrigin.split(',').map((o) => o.trim()),
    credentials: corsCredentials,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      DEVICE_ID_HEADER,
      WITHDRAWAL_IDEMPOTENCY_HEADER,
    ],
  });

  app.use(requestContextMiddleware);

  app.useGlobalPipes(
    new AppValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  setupSwagger(app);

  //Thiếu hook này thì khi dừng Docker hoặc restart tiến trình,
  //socket Redis vẫn mở, làm tiến trình bị treo. Khi chạy lại sẽ bị lỗi đụng cổng EADDRINUSE.
  app.enableShutdownHooks();

  const port = configService.get<number>('PORT', 3000);

  await app.listen(port, '0.0.0.0');
}
void bootstrap();
