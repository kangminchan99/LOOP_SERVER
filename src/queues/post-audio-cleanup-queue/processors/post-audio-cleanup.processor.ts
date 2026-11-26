import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import type { PostAudioCleanupResult } from '../../../upload/services/post-audio-cleanup.service';
import { PostAudioCleanupService } from '../../../upload/services/post-audio-cleanup.service';
import {
  CLEANUP_EXPIRED_POST_AUDIO_JOB,
  POST_AUDIO_CLEANUP_QUEUE,
} from '../post-audio-cleanup-queue.constants';

// 이 Worker에서는 한 번에 하나의 정리 작업만 실행한다.
@Processor(POST_AUDIO_CLEANUP_QUEUE, { concurrency: 1 })
export class PostAudioCleanupProcessor extends WorkerHost {
  constructor(private readonly cleanupService: PostAudioCleanupService) {
    super();
  }

  async process(
    job: Job<unknown, PostAudioCleanupResult | null, string>,
  ): Promise<PostAudioCleanupResult | null> {
    // 전용 큐에 잘못 들어온 작업은 실행하지 않는다.
    if (job.name !== CLEANUP_EXPIRED_POST_AUDIO_JOB) {
      throw new Error('지원하지 않는 음성 정리 작업입니다.');
    }

    // 기존 정리 로직을 실행하고 집계 결과를 반환한다.
    return await this.cleanupService.runBatch();
  }
}
