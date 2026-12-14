import type { DataSource } from 'typeorm';
import type { CacheService } from '../cache/cache.service';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const database = {
    isInitialized: true,
    query: jest.fn<Promise<unknown>, [string]>(),
  };
  const cache = { pingForReadiness: jest.fn<Promise<boolean>, []>() };
  let service: HealthService;

  beforeEach(() => {
    database.isInitialized = true;
    database.query.mockReset().mockResolvedValue([{ '?column?': 1 }]);
    cache.pingForReadiness.mockReset().mockResolvedValue(true);
    service = new HealthService(
      database as unknown as DataSource,
      cache as unknown as CacheService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('checks both dependencies again after the previous probe completes', async () => {
    await expect(service.isReady()).resolves.toBe(true);
    await expect(service.isReady()).resolves.toBe(true);

    expect(database.query.mock.calls).toEqual([['SELECT 1'], ['SELECT 1']]);
    expect(cache.pingForReadiness).toHaveBeenCalledTimes(2);
  });

  it('skips the query if the DataSource is not initialized', async () => {
    database.isInitialized = false;

    await expect(service.isReady()).resolves.toBe(false);
    expect(database.query).not.toHaveBeenCalled();
  });

  it('is not ready when PostgreSQL rejects the check', async () => {
    database.query.mockRejectedValueOnce(new Error('PostgreSQL unavailable'));

    await expect(service.isReady()).resolves.toBe(false);
  });

  it('is not ready when Redis is disconnected or rejects PING', async () => {
    cache.pingForReadiness
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Redis unavailable'));

    await expect(service.isReady()).resolves.toBe(false);
    await expect(service.isReady()).resolves.toBe(false);
  });

  it('shares a timed-out check until the original I/O settles, then recovers', async () => {
    jest.useFakeTimers();
    let finishQuery!: (value: unknown) => void;
    database.query.mockReturnValueOnce(
      new Promise((resolve) => {
        finishQuery = resolve;
      }),
    );

    const result = service.isReady();
    expect(service.isReady()).toBe(result);
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toBe(false);
    await expect(service.isReady()).resolves.toBe(false);
    expect(database.query).toHaveBeenCalledTimes(1);
    expect(cache.pingForReadiness).toHaveBeenCalledTimes(1);

    finishQuery([{ '?column?': 1 }]);
    await jest.advanceTimersByTimeAsync(0);

    await expect(service.isReady()).resolves.toBe(true);
    expect(database.query).toHaveBeenCalledTimes(2);
    expect(cache.pingForReadiness).toHaveBeenCalledTimes(2);
  });
});
