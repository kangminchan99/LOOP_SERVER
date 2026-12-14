import { randomUUID } from 'node:crypto';
import { BullModule, BullRegistrar, getQueueToken } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import type { DataSource } from 'typeorm';
import { deferred } from '../helpers/deferred';
import {
  CLEANUP_EXPIRED_POST_AUDIO_JOB,
  POST_AUDIO_CLEANUP_INTERVAL_MS,
  POST_AUDIO_CLEANUP_QUEUE,
  POST_AUDIO_CLEANUP_SCHEDULER_ID,
} from '../../src/queues/post-audio-cleanup-queue/post-audio-cleanup-queue.constants';
import { PostAudioCleanupQueueModule } from '../../src/queues/post-audio-cleanup-queue/post-audio-cleanup-queue.module';
import { PostAudioCleanupQueueService } from '../../src/queues/post-audio-cleanup-queue/services/post-audio-cleanup-queue.service';
import { WorkerStartupService } from '../../src/queues/services/worker-startup.service';
import { PostAudioAttachmentsRepository } from '../../src/upload/repositories/post-audio-attachments.repository';
import { PostAudioCleanupService } from '../../src/upload/services/post-audio-cleanup.service';
import type { PostAudioCleanupResult } from '../../src/upload/services/post-audio-cleanup.service';
import { UploadService } from '../../src/upload/services/upload/upload.service';
import { UploadModule } from '../../src/upload/upload.module';

// .env/AppModule 없이 고정된 테스트 Redis와 실행별 전용 prefix만 사용한다.
const connection = {
  host: '127.0.0.1',
  port: 56379,
  connectTimeout: 2000,
  maxRetriesPerRequest: null,
  retryStrategy: () => null,
};
type AudioQueue = Queue<
  Record<string, never>,
  PostAudioCleanupResult | null,
  string
>;
const emptyResult = { scanned: 0, deleted: 0, skipped: 0, failed: 0 };

describe('음성 정리 스케줄 + Nest Worker + 실제 테스트 Redis', () => {
  let module: TestingModule | undefined;
  let queue: AudioQueue;
  let prefix: string;
  let settings: Record<string, unknown>;
  const repository = {
    findExpiredUnattached: jest.fn(),
    markExpiredForDeletion: jest.fn(),
    deleteAfterStorageCleanup: jest.fn(),
    scheduleCleanupRetry: jest.fn(),
  };
  const storage = { deletePostAudioFile: jest.fn() };

  // 실제 배치의 보호 조건은 유지하고 DB·S3 접근만 가짜로 교체한다.
  @Module({
    providers: [
      {
        provide: PostAudioCleanupService,
        inject: [ConfigService],
        useFactory: (config: ConfigService) =>
          new PostAudioCleanupService(
            { manager: {} } as unknown as DataSource,
            repository as unknown as PostAudioAttachmentsRepository,
            storage as unknown as UploadService,
            config,
          ),
      },
    ],
    exports: [PostAudioCleanupService],
  })
  class TestUploadModule {}

  beforeEach(async () => {
    expect(process.env.NODE_ENV).toBe('test');
    prefix = `audio_queue_it_${randomUUID().replaceAll('-', '')}`;
    settings = {
      RESTORE_MODE: 'false',
      WORKERS_ENABLED: 'true',
      EXTERNAL_EFFECTS_ENABLED: 'true',
    };
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    repository.findExpiredUnattached.mockResolvedValue([]);
    module = await Test.createTestingModule({
      imports: [
        DiscoveryModule,
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          ignoreEnvVars: true,
        }),
        BullModule.forRoot({
          connection,
          prefix,
          skipMetasUpdate: true,
          extraOptions: { manualRegistration: true },
        }),
        PostAudioCleanupQueueModule,
      ],
      providers: [WorkerStartupService],
    })
      .overrideModule(UploadModule)
      .useModule(TestUploadModule)
      .overrideProvider(ConfigService)
      .useValue({ get: (key: string) => settings[key] })
      .compile();
    queue = module.get<AudioQueue>(getQueueToken(POST_AUDIO_CLEANUP_QUEUE));
    await queue.waitUntilReady();
  });

  afterEach(async () => {
    try {
      // Worker를 먼저 종료한 다음 이 실행의 큐만 제거한다. FLUSHDB는 금지한다.
      await module?.close();
      module = undefined;
      if (prefix) {
        const cleanup = new Queue(POST_AUDIO_CLEANUP_QUEUE, {
          connection,
          prefix,
          skipMetasUpdate: true,
        });
        try {
          await cleanup.obliterate({ force: true });
        } finally {
          await cleanup.close();
        }
      }
    } finally {
      jest.restoreAllMocks();
    }
  });

  async function waitForCompletion(): Promise<void> {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if ((await queue.getCompletedCount()) > 0) return;
      const failures = await queue.getFailed();
      if (failures.length)
        throw new Error(
          '테스트 음성 큐 작업 실패: ' + failures[0].failedReason,
        );
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('테스트 음성 큐 작업 완료 대기 시간 초과');
  }

  function expectNoDataEffects(): void {
    for (const method of Object.values(repository))
      expect(method).not.toHaveBeenCalled();
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
  }

  it('실제 모듈이 1분 스케줄을 등록하고 첫 작업을 배치까지 전달한다', async () => {
    await module!.init();
    await waitForCompletion();
    expect(await queue.getGlobalConcurrency()).toBe(1);
    expect(
      await queue.getJobScheduler(POST_AUDIO_CLEANUP_SCHEDULER_ID),
    ).toMatchObject({ every: POST_AUDIO_CLEANUP_INTERVAL_MS });
    const completed = await queue.getCompleted();
    expect(completed[0].name).toBe(CLEANUP_EXPIRED_POST_AUDIO_JOB);
    expect(completed[0].returnvalue).toEqual(emptyResult);
    expect(repository.findExpiredUnattached).toHaveBeenCalled();
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    // 두 번째 실행을 1분 기다리지 않고 다음 지연 작업 예약을 확인한다.
    expect(await queue.getDelayedCount()).toBeGreaterThan(0);
  });

  it('같은 고정 ID로 재등록해도 스케줄이 하나만 유지된다', async () => {
    const service = module!.get(PostAudioCleanupQueueService);
    await service.registerScheduler();
    await service.registerScheduler();
    expect(await queue.getJobSchedulersCount()).toBe(1);
    expect(await queue.getGlobalConcurrency()).toBe(1);
    expectNoDataEffects();
  });

  it('종료 요청은 진행 중인 작업을 기다리고 대기열 전체를 멈추지 않는다', async () => {
    const entered = deferred<void>();
    const finish = deferred<[]>();
    repository.findExpiredUnattached.mockImplementationOnce(() => {
      entered.resolve();
      return finish.promise;
    });

    try {
      await module!.init();
      await entered.promise;
      const nextJob = await queue.add(CLEANUP_EXPIRED_POST_AUDIO_JOB, {});
      const startup = module!.get(WorkerStartupService);
      const closing = startup.closeWorkers();

      expect(await queue.getActiveCount()).toBe(1);
      expect(await queue.isPaused()).toBe(false);
      finish.resolve([]);
      await closing;

      expect(await queue.getCompletedCount()).toBe(1);
      expect(await nextJob.getState()).toBe('waiting');
      expect(repository.findExpiredUnattached).toHaveBeenCalledTimes(1);
      expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    } finally {
      finish.resolve([]);
    }
  });

  it('Worker를 끄면 기존 대기 작업과 스케줄을 처리하지 않는다', async () => {
    settings.WORKERS_ENABLED = 'false';
    const job = await queue.add(CLEANUP_EXPIRED_POST_AUDIO_JOB, {});
    const registrar = jest.spyOn(module!.get(BullRegistrar), 'register');
    await module!.init();
    expect(registrar).not.toHaveBeenCalled();
    expect(await queue.getJobSchedulersCount()).toBe(0);
    expect(await job.getState()).toBe('waiting');
    expectNoDataEffects();
  });

  it('외부 작업을 끄면 기존 작업을 소비해도 DB·S3 본문은 실행하지 않는다', async () => {
    settings.EXTERNAL_EFFECTS_ENABLED = 'false';
    // 부팅 전에 남아 있던 작업을 재현한다.
    const job = await queue.add(CLEANUP_EXPIRED_POST_AUDIO_JOB, {});
    await module!.init();
    await waitForCompletion();
    expect(await queue.getJobSchedulersCount()).toBe(0);
    expect((await queue.getJob(job.id!))?.returnvalue).toBeNull();
    expectNoDataEffects();
  });

  it('복원 모드에서는 기존 작업 소비와 새 스케줄 등록을 모두 막는다', async () => {
    settings.RESTORE_MODE = 'true';
    settings.WORKERS_ENABLED = 'false';
    settings.EXTERNAL_EFFECTS_ENABLED = 'false';
    const job = await queue.add(CLEANUP_EXPIRED_POST_AUDIO_JOB, {});
    const registrar = jest.spyOn(module!.get(BullRegistrar), 'register');
    await module!.init();
    expect(registrar).not.toHaveBeenCalled();
    expect(await queue.getJobSchedulersCount()).toBe(0);
    expect(await job.getState()).toBe('waiting');
    await expect(
      module!.get(PostAudioCleanupQueueService).registerScheduler(),
    ).rejects.toThrow(
      '복원 검증 모드에서는 데이터 변경 요청을 처리할 수 없습니다.',
    );
    expect(await queue.getJobSchedulersCount()).toBe(0);
    expectNoDataEffects();
  });
});
