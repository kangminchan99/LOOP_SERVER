import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { RESTORE_READ_ONLY_MESSAGE } from '../../../../config/restore.config';
import {
  CLEANUP_OLD_READ_NOTIFICATIONS_JOB,
  SEND_NEW_POST_NOTIFICATION_JOB,
} from '../../notification-queue.constants';
import { NotificationQueueService } from './notification-queue.service';

describe('NotificationQueueService restore protection', () => {
  const queue = { add: jest.fn<Promise<void>, [string, unknown, unknown]>() };
  const operations = [
    {
      name: 'new post notification',
      invoke: (service: NotificationQueueService) =>
        service.addNewPostNotificationJob({
          postId: 12,
          title: '새 글',
          authorId: 7,
        }),
      job: SEND_NEW_POST_NOTIFICATION_JOB,
      data: { postId: 12, title: '새 글', authorId: 7 },
    },
    {
      name: 'old read notifications cleanup',
      invoke: (service: NotificationQueueService) =>
        service.addCleanupOldReadNotificationsJob({ days: 30 }),
      job: CLEANUP_OLD_READ_NOTIFICATIONS_JOB,
      data: { days: 30 },
    },
  ];

  function createService(restoreMode: unknown) {
    const config = new ConfigService();
    jest.spyOn(config, 'get').mockImplementation((key: string) => {
      return key === 'RESTORE_MODE' ? restoreMode : undefined;
    });
    return new NotificationQueueService(queue as unknown as Queue, config);
  }

  beforeEach(() => queue.add.mockReset().mockResolvedValue(undefined));
  afterEach(() => jest.restoreAllMocks());

  it.each(operations)(
    'rejects $name before adding any job while restoring',
    async ({ invoke }) => {
      const service = createService('true');
      const error: unknown = await invoke(service).catch(
        (error: unknown) => error,
      );

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      if (!(error instanceof ServiceUnavailableException)) {
        throw new Error('Expected a 503 restore rejection.');
      }
      expect(error.getStatus()).toBe(503);
      expect(error.message).toBe(RESTORE_READ_ONLY_MESSAGE);
      expect(queue.add).not.toHaveBeenCalled();
    },
  );

  it.each(['false', undefined])(
    'preserves both job payloads and retry/retention options with RESTORE_MODE=%s',
    async (restoreMode) => {
      const service = createService(restoreMode);

      for (const { invoke, job, data } of operations) {
        await invoke(service);
        expect(queue.add).toHaveBeenCalledWith(job, data, {
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: false,
        });
      }
      expect(queue.add).toHaveBeenCalledTimes(2);
    },
  );

  it.each(operations)(
    'does not hide malformed restore configuration for $name',
    async ({ invoke }) => {
      const service = createService('TRUE');

      await expect(invoke(service)).rejects.toThrow(
        'RESTORE_MODE는 true 또는 false로 설정해야 합니다.',
      );
      expect(queue.add).not.toHaveBeenCalled();
    },
  );

  it.each(operations)(
    'propagates queue failure for $name normally',
    async ({ invoke }) => {
      const service = createService('false');
      const failure = new Error('Queue add failed');
      queue.add.mockRejectedValueOnce(failure);

      await expect(invoke(service)).rejects.toBe(failure);
      expect(queue.add).toHaveBeenCalledTimes(1);
    },
  );
});
