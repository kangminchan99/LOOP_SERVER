import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { CacheService } from './cache.service';

// 실제 Redis 생성자와 네트워크 연결을 모두 대체한다.
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn(),
}));

describe('CacheService restore isolation', () => {
  const redisConstructor = jest.mocked(Redis);
  const redis = {
    status: 'ready',
    ping: jest.fn<Promise<string>, []>(),
    get: jest.fn<Promise<string | null>, [string]>(),
    set: jest.fn<Promise<'OK'>, [string, string, string, number]>(),
    scanStream: jest.fn<
      AsyncIterable<string[]>,
      [{ match: string; count: number }]
    >(),
    del: jest.fn<Promise<number>, string[]>(),
    quit: jest.fn<Promise<'OK'>, []>(),
  };

  function createConfig(restoreMode: unknown) {
    const config = new ConfigService();
    const settings: Record<string, string> = {
      REDIS_HOST: 'test-redis.invalid',
      REDIS_PORT: '6387',
    };
    jest.spyOn(config, 'get').mockImplementation((key: string) => {
      return key === 'RESTORE_MODE' ? restoreMode : undefined;
    });
    const getOrThrow = jest
      .spyOn(config, 'getOrThrow')
      .mockImplementation((key: string) => {
        if (!(key in settings))
          throw new Error(`Unexpected config key: ${key}`);
        return settings[key];
      });
    return { config, getOrThrow };
  }

  beforeEach(() => {
    jest.resetAllMocks();
    redis.status = 'ready';
    redisConstructor.mockReturnValue(redis as unknown as Redis);
    redis.set.mockResolvedValue('OK');
    redis.del.mockResolvedValue(1);
    redis.quit.mockResolvedValue('OK');
  });

  afterEach(() => jest.restoreAllMocks());

  it('bypasses every cache operation without constructing Redis while restoring', async () => {
    const { config, getOrThrow } = createConfig('true');
    const cache = new CacheService(config);
    const toJSON = jest.fn(() => {
      throw new Error('복원 모드에서는 직렬화도 필요하지 않습니다.');
    });

    await expect(cache.pingForReadiness()).resolves.toBe(true);
    await expect(cache.getJson('posts:1')).resolves.toBeNull();
    await expect(
      cache.setJson('posts:1', { toJSON }, 60),
    ).resolves.toBeUndefined();
    await expect(cache.deleteByPattern('posts:*')).resolves.toBeUndefined();
    await expect(cache.onModuleDestroy()).resolves.toBeUndefined();

    expect(redisConstructor).not.toHaveBeenCalled();
    expect(getOrThrow).not.toHaveBeenCalled();
    expect(toJSON).not.toHaveBeenCalled();
    for (const method of Object.values(redis)) {
      if (typeof method === 'function') expect(method).not.toHaveBeenCalled();
    }
  });

  it('does not queue PING while Redis is reconnecting', async () => {
    redis.status = 'reconnecting';
    const { config } = createConfig('false');
    const cache = new CacheService(config);

    await expect(cache.pingForReadiness()).resolves.toBe(false);
    expect(redis.ping).not.toHaveBeenCalled();
  });

  it('requires PONG and propagates a Redis error to the readiness check', async () => {
    const { config } = createConfig('false');
    const cache = new CacheService(config);
    const failure = new Error('Redis unavailable');
    redis.ping
      .mockResolvedValueOnce('PONG')
      .mockResolvedValueOnce('unexpected')
      .mockRejectedValueOnce(failure);

    await expect(cache.pingForReadiness()).resolves.toBe(true);
    await expect(cache.pingForReadiness()).resolves.toBe(false);
    await expect(cache.pingForReadiness()).rejects.toBe(failure);
  });

  it.each(['false', undefined])(
    'preserves connection and JSON operations with RESTORE_MODE=%s',
    async (restoreMode) => {
      const { config, getOrThrow } = createConfig(restoreMode);
      const cache = new CacheService(config);
      redis.get.mockResolvedValueOnce('{"id":1}').mockResolvedValueOnce(null);

      await expect(cache.getJson<{ id: number }>('posts:1')).resolves.toEqual({
        id: 1,
      });
      await expect(cache.getJson('posts:missing')).resolves.toBeNull();
      await cache.setJson('posts:1', { id: 1 }, 60);
      await cache.onModuleDestroy();

      expect(redisConstructor).toHaveBeenCalledTimes(1);
      expect(redisConstructor).toHaveBeenCalledWith({
        host: 'test-redis.invalid',
        port: 6387,
        maxRetriesPerRequest: 2,
      });
      expect(getOrThrow).toHaveBeenCalledWith('REDIS_HOST');
      expect(getOrThrow).toHaveBeenCalledWith('REDIS_PORT');
      expect(redis.get).toHaveBeenNthCalledWith(1, 'posts:1');
      expect(redis.get).toHaveBeenNthCalledWith(2, 'posts:missing');
      expect(redis.set).toHaveBeenCalledWith('posts:1', '{"id":1}', 'EX', 60);
      expect(redis.quit).toHaveBeenCalledTimes(1);
    },
  );

  it('preserves SCAN-based invalidation and skips empty key batches normally', async () => {
    const { config } = createConfig('false');
    const cache = new CacheService(config);
    redis.scanStream.mockReturnValue(
      (async function* () {
        await Promise.resolve();
        yield [];
        yield ['posts:1', 'posts:2'];
        yield ['posts:3'];
      })(),
    );

    await cache.deleteByPattern('posts:*');

    expect(redis.scanStream).toHaveBeenCalledWith({
      match: 'posts:*',
      count: 100,
    });
    expect(redis.del).toHaveBeenCalledTimes(2);
    expect(redis.del).toHaveBeenNthCalledWith(1, 'posts:1', 'posts:2');
    expect(redis.del).toHaveBeenNthCalledWith(2, 'posts:3');
  });

  it('does not hide invalid JSON or Redis failures in normal mode', async () => {
    const { config } = createConfig('false');
    const cache = new CacheService(config);
    const failure = new Error('Redis unavailable');
    redis.get.mockResolvedValueOnce('not-json').mockRejectedValueOnce(failure);
    redis.set.mockRejectedValueOnce(failure);
    redis.quit.mockRejectedValueOnce(failure);

    await expect(cache.getJson('posts:1')).rejects.toThrow(SyntaxError);
    await expect(cache.getJson('posts:2')).rejects.toBe(failure);
    await expect(cache.setJson('posts:1', {}, 60)).rejects.toBe(failure);
    await expect(cache.onModuleDestroy()).rejects.toBe(failure);
  });

  it.each(['TRUE', 'true ', '', null, true])(
    'rejects malformed RESTORE_MODE=%s before Redis configuration or connection',
    (restoreMode) => {
      const { config, getOrThrow } = createConfig(restoreMode);

      expect(() => new CacheService(config)).toThrow(
        'RESTORE_MODE는 true 또는 false로 설정해야 합니다.',
      );
      expect(redisConstructor).not.toHaveBeenCalled();
      expect(getOrThrow).not.toHaveBeenCalled();
    },
  );
});
