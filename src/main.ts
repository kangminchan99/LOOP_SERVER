import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { createValidationPipe } from './common/pipes/create-validation-pipe';
import { getRestoreMode } from './config/restore.config';
import { getTrustedProxyIp } from './config/trusted-proxy.config';
import { WorkerStartupService } from './queues/services/worker-startup.service';
import { DrainSocketAdapter } from './shutdown/drain-socket.adapter';
import { createShutdownHandler } from './shutdown/graceful-shutdown';
import { createShutdownMiddleware } from './shutdown/shutdown-http';
import { ShutdownState } from './shutdown/shutdown-state.service';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const configService = app.get(ConfigService);
  const trustedProxyIp = getTrustedProxyIp(configService);
  if (trustedProxyIp) app.set('trust proxy', trustedProxyIp);

  const shutdown = app.get(ShutdownState);
  const workers = app.get(WorkerStartupService);
  app.use(createShutdownMiddleware(shutdown));
  app.useWebSocketAdapter(new DrainSocketAdapter(app, shutdown));
  app.useGlobalPipes(createValidationPipe());

  // Swagger 설정
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Loop Server API')
    .setDescription('Loop Server REST API Documentation')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api-docs', app, swaggerDocument);

  // CORS 설정
  const adminWebOrigin = configService.get<string>('ADMIN_WEB_ORIGIN');

  app.enableCors({
    origin: adminWebOrigin ? [adminWebOrigin] : false,
    credentials: true,
  });

  // 복원 검증 서버는 기본적으로 외부 네트워크에 공개하지 않는다.
  if (getRestoreMode(configService)) {
    await app.listen(process.env.PORT ?? 3000, '127.0.0.1');
  } else {
    await app.listen(process.env.PORT ?? 3000);
  }

  // Nest의 소멸 훅 호출 전에 요청과 Worker를 먼저 정리한다.
  const stop = createShutdownHandler(app, shutdown, () =>
    workers.closeWorkers(),
  );
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}
void bootstrap();
