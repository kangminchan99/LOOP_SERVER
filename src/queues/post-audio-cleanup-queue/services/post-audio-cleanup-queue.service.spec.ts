import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RESTORE_READ_ONLY_MESSAGE } from '../../../config/restore.config';
import {
  CLEANUP_EXPIRED_POST_AUDIO_JOB,
  POST_AUDIO_CLEANUP_INTERVAL_MS,
  POST_AUDIO_CLEANUP_SCHEDULER_ID,
} from '../post-audio-cleanup-queue.constants';
import { PostAudioCleanupQueueService } from './post-audio-cleanup-queue.service';

describe('PostAudioCleanupQueueService restore protection', () => {
  const queue = {
    setGlobalConcurrency: jest.fn<Promise<void>, [number]>(),
    upsertJobScheduler: jest.fn<Promise<void>, [string, unknown, unknown]>(),
  };

  function createService(restoreMode: unknown) {
    const config = new ConfigService();
    jest.spyOn(config, 'get').mockImplementation((key: string) => {
      return key === 'RESTORE_MODE' ? restoreMode : undefined;
    });
    // Queue 인스턴스 대신 필요한 명령만 주입하여 Redis에 연결하지 않는다.
    return new PostAudioCleanupQueueService(
      queue as unknown as ConstructorParameters<
        typeof PostAudioCleanupQueueService
      >[0],
      config,
    );
  }

  beforeEach(() => {
    queue.setGlobalConcurrency.mockReset().mockResolvedValue(undefined);
    queue.upsertJobScheduler.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('rejects scheduler registration before changing queue concurrency or schedules while restoring', async () => {
    const service = createService('true');
    const error: unknown = await service
      .registerScheduler()
      .catch((error: unknown) => error);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    if (!(error instanceof ServiceUnavailableException)) {
      throw new Error('Expected a 503 restore rejection.');
    }
    expect(error.getStatus()).toBe(503);
    expect(error.message).toBe(RESTORE_READ_ONLY_MESSAGE);
    expect(queue.setGlobalConcurrency).not.toHaveBeenCalled();
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it.each(['false', undefined])(
    'preserves scheduler registration options and order with RESTORE_MODE=%s',
    async (restoreMode) => {
      const service = createService(restoreMode);

      await service.registerScheduler();

      expect(queue.setGlobalConcurrency).toHaveBeenCalledTimes(1);
      expect(queue.setGlobalConcurrency).toHaveBeenCalledWith(1);
      expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
      expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
        POST_AUDIO_CLEANUP_SCHEDULER_ID,
        { every: POST_AUDIO_CLEANUP_INTERVAL_MS },
        {
          name: CLEANUP_EXPIRED_POST_AUDIO_JOB,
          data: {},
          opts: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: { count: 100 },
            removeOnFail: { count: 1_000 },
          },
        },
      );
      expect(
        queue.setGlobalConcurrency.mock.invocationCallOrder[0],
      ).toBeLessThan(queue.upsertJobScheduler.mock.invocationCallOrder[0]);
    },
  );

  it.each(['TRUE', 'false ', '', null, true])(
    'rejects malformed RESTORE_MODE=%s without altering the queue',
    async (restoreMode) => {
      const service = createService(restoreMode);

      await expect(service.registerScheduler()).rejects.toThrow(
        'RESTORE_MODE는 true 또는 false로 설정해야 합니다.',
      );
      expect(queue.setGlobalConcurrency).not.toHaveBeenCalled();
      expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
    },
  );

  it('does not attempt to register a scheduler if concurrency setup fails normally', async () => {
    const service = createService('false');
    const failure = new Error('Queue concurrency setup failed');
    queue.setGlobalConcurrency.mockRejectedValueOnce(failure);

    await expect(service.registerScheduler()).rejects.toBe(failure);
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it('propagates scheduler registration errors normally', async () => {
    const service = createService('false');
    const failure = new Error('Scheduler registration failed');
    queue.upsertJobScheduler.mockRejectedValueOnce(failure);

    await expect(service.registerScheduler()).rejects.toBe(failure);
    expect(queue.setGlobalConcurrency).toHaveBeenCalledWith(1);
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
  });
});
