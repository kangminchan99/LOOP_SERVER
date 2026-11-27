import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { UploadModule } from '../../upload/upload.module';
import { POST_AUDIO_CLEANUP_QUEUE } from './post-audio-cleanup-queue.constants';
import { PostAudioCleanupProcessor } from './processors/post-audio-cleanup.processor';
import { PostAudioCleanupQueueService } from './services/post-audio-cleanup-queue.service';

@Module({
  imports: [
    // AppModule에 설정된 Redis 연결로 전용 큐를 등록한다.
    BullModule.registerQueue({
      name: POST_AUDIO_CLEANUP_QUEUE,
    }),

    // UploadModule에서 내보낸 정리 서비스를 사용한다.
    UploadModule,
  ],
  providers: [
    PostAudioCleanupProcessor,
    // NestJS가 서비스를 생성하고 의존성을 주입한다.
    PostAudioCleanupQueueService,
  ],
  // 다른 모듈에서 이 서비스를 주입받을 수 있게 한다.
  exports: [PostAudioCleanupQueueService],
})
export class PostAudioCleanupQueueModule {}
