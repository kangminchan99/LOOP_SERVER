import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { createValidationPipe } from './common/pipes/create-validation-pipe';
import { getRestoreMode } from './config/restore.config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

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
  const configService = app.get(ConfigService);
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
}
void bootstrap();
