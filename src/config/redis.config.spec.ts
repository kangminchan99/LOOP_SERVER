import { ConfigService } from '@nestjs/config';
import { rootCertificates } from 'node:tls';
import { createRedisConnectionOptions } from './redis.config';

const base = { REDIS_HOST: 'redis.example.test', REDIS_PORT: '6379' };
const prod = { ...base, NODE_ENV: 'production', REDIS_PASSWORD: 'test-only' };

function config(values: Record<string, string | undefined>): ConfigService {
  const result = new ConfigService();
  jest.spyOn(result, 'get').mockImplementation((key: string) => values[key]);
  jest.spyOn(result, 'getOrThrow').mockImplementation((key: string) => {
    if (values[key] === undefined) throw new Error(key + ' is required');
    return values[key];
  });
  return result;
}

describe('공통 Redis 연결 옵션', () => {
  afterEach(() => jest.restoreAllMocks());

  it('로컬 기본값은 기존 평문 Redis에 연결하고 연결별 재시도를 건드리지 않는다', () => {
    expect(createRedisConnectionOptions(config(base))).toEqual({
      host: base.REDIS_HOST,
      port: 6379,
    });
  });

  it('운영에서 TLS를 기본으로 강제하고 사용자 이름 없는 AUTH 토큰도 전달한다', () => {
    const options = createRedisConnectionOptions(config(prod));
    expect(options).toMatchObject({
      host: base.REDIS_HOST,
      port: 6379,
      password: prod.REDIS_PASSWORD,
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        servername: base.REDIS_HOST,
      },
    });
    expect(options).not.toHaveProperty('username');
    expect(options).not.toHaveProperty('maxRetriesPerRequest');
  });

  it('운영의 ACL 사용자와 사설 CA를 지정할 수 있다', () => {
    const ca = rootCertificates[0];
    const options = createRedisConnectionOptions(
      config({
        ...prod,
        REDIS_TLS: 'true',
        REDIS_USERNAME: 'test-user',
        REDIS_TLS_CA: ca,
      }),
    );
    expect(options.username).toBe('test-user');
    expect(options.tls?.ca).toBe(ca);
    expect(options.tls?.rejectUnauthorized).toBe(true);
  });

  it('복원용 운영 BullMQ 연결에도 TLS와 지정된 인증을 유지한다', () => {
    const options = createRedisConnectionOptions(
      config({
        ...prod,
        RESTORE_MODE: 'true',
        REDIS_HOST: 'restore-redis.example.test',
        REDIS_USERNAME: 'restore-isolated-user',
        REDIS_PASSWORD: 'restore-test-only',
      }),
    );
    expect(options).toMatchObject({
      username: 'restore-isolated-user',
      password: 'restore-test-only',
      tls: {
        rejectUnauthorized: true,
        servername: 'restore-redis.example.test',
      },
    });
  });

  it('운영에서는 비밀번호 없이 연결하지 않으며 명시한 평문도 거절한다', () => {
    expect(() =>
      createRedisConnectionOptions(config({ ...prod, REDIS_PASSWORD: '' })),
    ).toThrow('REDIS_PASSWORD');
    expect(() =>
      createRedisConnectionOptions(config({ ...prod, REDIS_TLS: 'false' })),
    ).toThrow('TLS');
  });

  it('개발에서도 ACL 사용자 이름만 넣거나 비활성 TLS에 CA를 넣으면 거절한다', () => {
    expect(() =>
      createRedisConnectionOptions(
        config({ ...base, REDIS_USERNAME: 'only-user' }),
      ),
    ).toThrow('REDIS_PASSWORD');
    expect(() =>
      createRedisConnectionOptions(
        config({ ...base, REDIS_TLS_CA: rootCertificates[0] }),
      ),
    ).toThrow('REDIS_TLS_CA');
  });

  it('연결 옵션의 잘못된 형식은 실제 연결을 만들기 전에 거절한다', () => {
    expect(() =>
      createRedisConnectionOptions(config({ ...prod, REDIS_TLS: 'TRUE' })),
    ).toThrow('REDIS_TLS');
    expect(() =>
      createRedisConnectionOptions(
        config({ ...prod, REDIS_TLS_CA: 'not a PEM' }),
      ),
    ).toThrow('REDIS_TLS_CA');
    expect(() =>
      createRedisConnectionOptions(
        config({ ...prod, REDIS_HOST: 'rediss://example.test' }),
      ),
    ).toThrow('REDIS_HOST');
    expect(() =>
      createRedisConnectionOptions(config({ ...prod, REDIS_PORT: '65536' })),
    ).toThrow('REDIS_PORT');
  });

  it('인증 오류에 ioredis가 붙인 AUTH 인수를 지우고 명령 재시도를 요청하지 않는다', () => {
    const options = createRedisConnectionOptions(config(prod));
    const error = Object.assign(new Error('WRONGPASS'), {
      command: { name: 'auth', args: ['user', 'test-only-credential'] },
    });
    expect(options.reconnectOnError?.(error)).toBe(false);
    expect(error.command.args).toEqual([]);
    expect(error.message).toBe('WRONGPASS');
  });
});
