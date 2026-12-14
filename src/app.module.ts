import { Module } from '@nestjs/common';
// ConfigModule, ConfigService 추가 (환경변수 로드)
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminSseModule } from './admin-sse/admin-sse.module';
import { AdminModule } from './admin/admin.module';
import { AiModule } from './ai/ai.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AttendanceModule } from './attendance/attendance.module';
import { AuthModule } from './auth/auth.module';
import { CacheModule } from './cache/cache.module';
import { ChatModule } from './chat/chat.module';
import { CommentsModule } from './comments/comments.module';
import { createThrottlerOptions } from './config/throttler.config';
import { createDatabaseOptions } from './config/database.config';
import { createRedisConnectionOptions } from './config/redis.config';
import {
  getRestoreMode,
  validateRestoreEnvironment,
} from './config/restore.config';
import { RestoreReadOnlyGuard } from './common/guards/restore-read-only.guard';
import { RestoreSafetyService } from './common/services/restore-safety.service';
import { CouponsModule } from './coupons/coupons.module';
import { HealthModule } from './health/health.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PostsModule } from './posts/posts.module';
import { NotificationQueueModule } from './queues/notification-queue/notification-queue.module';
import { ShutdownModule } from './shutdown/shutdown.module';
import { UploadModule } from './upload/upload.module';
import { UserBlocksModule } from './user-blocks/user-blocks.module';
import { UsersModule } from './users/users.module';
import { WorkerStartupService } from './queues/services/worker-startup.service';
import { PostAudioCleanupQueueModule } from './queues/post-audio-cleanup-queue/post-audio-cleanup-queue.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      // NODE_ENV 값에 따라
      envFilePath:
        process.env.ENV_FILE_PATH ??
        `.env.${process.env.NODE_ENV || 'development'}`,
      // 모든 모듈에서 별도 import 없이 환경변수 사용 가능
      isGlobal: true,
      validate: validateRestoreEnvironment,
    }),

    // 같은 사용자/IP가 60초 안에 100번 넘게 요청하면 차단 (전역 기본 제한)
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: createThrottlerOptions,
    }),

    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],

      // Worker를 자동 등록하지 않고 시작 서비스에서 결정한다.
      extraOptions: {
        manualRegistration: true,
      },

      useFactory: (config: ConfigService) => ({
        // 복원 중 큐 초기화 메타데이터 쓰기도 건너뛴다.
        skipMetasUpdate: getRestoreMode(config),
        connection: createRedisConnectionOptions(config),
      }),
    }),

    // forRootAsync - 환경변수가 로드된 후 DB 연결하도록 비동기로 설정
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], // ConfigModule에서 환경변수를 가져올 수 있도록 등록
      inject: [ConfigService], // ConfigService를 useFactory 함수에 주입
      useFactory: createDatabaseOptions,
    }),
    CouponsModule,
    CacheModule,
    HealthModule,
    ShutdownModule,
    DiscoveryModule,
    UsersModule,
    AuthModule,
    PostsModule,
    UploadModule,
    AttendanceModule,
    NotificationsModule,
    NotificationQueueModule,
    // 음성 정리 큐와 관련 서비스를 서버에 연결한다.
    PostAudioCleanupQueueModule,
    CommentsModule,
    AiModule,
    AdminModule,
    ChatModule,
    AdminSseModule,
    UserBlocksModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    RestoreSafetyService,
    WorkerStartupService,
    {
      provide: APP_GUARD,
      useClass: RestoreReadOnlyGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
