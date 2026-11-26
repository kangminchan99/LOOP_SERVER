import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { assertRestoreWritesAllowed } from '../../../config/restore.config';
import type { Queue } from 'bullmq';
import type { PostAudioCleanupResult } from '../../../upload/services/post-audio-cleanup.service';
import {
  CLEANUP_EXPIRED_POST_AUDIO_JOB,
  POST_AUDIO_CLEANUP_INTERVAL_MS,
  POST_AUDIO_CLEANUP_QUEUE,
  POST_AUDIO_CLEANUP_SCHEDULER_ID,
} from '../post-audio-cleanup-queue.constants';

@Injectable()
export class PostAudioCleanupQueueService {
  constructor(
    @InjectQueue(POST_AUDIO_CLEANUP_QUEUE)
    private readonly queue: Queue<
      Record<string, never>,
      PostAudioCleanupResult | null,
      string
    >,
    private readonly configService: ConfigService,
  ) {}

  async registerScheduler(): Promise<void> {
    // 복원 중에는 기존 스케줄·큐 설정도 변경하지 않는다.
    assertRestoreWritesAllowed(this.configService);
    // 같은 큐를 사용하는 모든 서버를 합쳐 동시 실행을 1개로 제한한다.
    await this.queue.setGlobalConcurrency(1);

    // 고정 ID로 주기 작업을 생성하거나 기존 설정을 갱신한다.
    await this.queue.upsertJobScheduler(
      POST_AUDIO_CLEANUP_SCHEDULER_ID,
      { every: POST_AUDIO_CLEANUP_INTERVAL_MS },
      {
        name: CLEANUP_EXPIRED_POST_AUDIO_JOB,
        data: {},
        opts: {
          // 후보 조회 실패 등 배치 전체 오류에 대한 재시도
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5_000,
          },

          // Redis에 작업 이력이 무한히 쌓이지 않도록 제한한다.
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 1_000 },
        },
      },
    );
  }
}
