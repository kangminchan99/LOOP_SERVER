import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { UploadModule } from '../../upload/upload.module';
import { POST_AUDIO_CLEANUP_QUEUE } from './post-audio-cleanup-queue.constants';
import { PostAudioCleanupProcessor } from './processors/post-audio-cleanup.processor';

@Module({
  imports: [
    // AppModule에 설정된 Redis 연결로 전용 큐를 등록한다.
    BullModule.registerQueue({
      name: POST_AUDIO_CLEANUP_QUEUE,
    }),

    // UploadModule에서 내보낸 정리 서비스를 사용한다.
    UploadModule,
  ],
  providers: [PostAudioCleanupProcessor],
})
export class PostAudioCleanupQueueModule {}
