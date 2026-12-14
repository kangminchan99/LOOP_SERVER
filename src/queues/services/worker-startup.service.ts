import { BullRegistrar, WorkerHost } from '@nestjs/bullmq';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService } from '@nestjs/core';
import { getExternalEffectsEnabled } from '../../config/external-effects.config';
import { getRestoreMode } from '../../config/restore.config';
import { getWorkersEnabled } from '../../config/worker.config';
import { PostAudioCleanupQueueService } from '../post-audio-cleanup-queue/services/post-audio-cleanup-queue.service';

@Injectable()
export class WorkerStartupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkerStartupService.name);
  private registered = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly bullRegistrar: BullRegistrar,
    private readonly audioCleanupQueueService: PostAudioCleanupQueueService,
    private readonly discovery: DiscoveryService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // 1. 복원 검증에서는 스케줄과 Worker를 시작하지 않는다.
    if (getRestoreMode(this.configService)) {
      this.logger.warn(
        '복원 검증 모드에서는 스케줄과 Worker를 시작하지 않습니다.',
      );
      return;
    }

    // 2. 이 프로세스의 Worker 실행 여부를 확인한다.
    if (!getWorkersEnabled(this.configService)) {
      this.logger.warn('이 프로세스의 BullMQ Worker 실행을 비활성화했습니다.');
      return;
    }

    // 3. 실제 파일 삭제를 허용할 때만 정리 스케줄을 등록한다.
    if (getExternalEffectsEnabled(this.configService)) {
      await this.audioCleanupQueueService.registerScheduler();
    } else {
      this.logger.warn(
        '외부 작업 비활성화로 음성 정리 스케줄 등록을 건너뜁니다.',
      );
    }

    // 4. 준비가 끝나면 등록된 Processor의 Worker를 생성한다.
    this.bullRegistrar.register();
    this.registered = true;
  }

  async closeWorkers(): Promise<void> {
    // Skipped registration in restore/API-only mode leaves no Workers to close.
    if (!this.registered) return;

    await Promise.all(
      this.discovery
        .getProviders()
        .map((provider) => provider.instance as unknown)
        .filter(
          (instance): instance is WorkerHost => instance instanceof WorkerHost,
        )
        .map((processor) => processor.worker.close()),
    );
  }
}
