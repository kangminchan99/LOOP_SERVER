import { ConfigService } from '@nestjs/config';
import { rootCertificates } from 'node:tls';
import { createDatabaseOptions } from './database.config';

const testCa = rootCertificates[0];
const productionDb = {
  DB_HOST: 'db.loop.example',
  DB_USER: 'loop_app',
  DB_PASSWORD: 'test-only-password',
  DB_NAME: 'loop',
  DB_SSL_CA: testCa,
};

function createConfig(values: Record<string, unknown> = {}): ConfigService {
  const config = new ConfigService();
  // 실행 중인 셸 환경변수나 실제 DB 연결에 의존하지 않는다.
  jest.spyOn(config, 'get').mockImplementation((key: string) => values[key]);
  return config;
}

function createPostgresOptions(values: Record<string, unknown> = {}) {
  const options = createDatabaseOptions(createConfig(values));
  if (options.type !== 'postgres') {
    throw new Error('PostgreSQL 연결 설정이 필요합니다.');
  }
  return options;
}

describe('데이터베이스 연결 설정', () => {
  afterEach(() => jest.restoreAllMocks());

  it('접속 대상과 엔티티 검색 경로를 기존과 동일하게 전달한다', () => {
    const options = createPostgresOptions({
      DB_HOST: 'isolated-db',
      DB_PORT: '5433',
      DB_USER: 'restore-reader',
      DB_PASSWORD: 'test-only-password',
      DB_NAME: 'restored-loop',
    });

    expect(options).toMatchObject({
      type: 'postgres',
      host: 'isolated-db',
      port: 5433,
      username: 'restore-reader',
      password: 'test-only-password',
      database: 'restored-loop',
      entities: [__dirname + '/../**/*.entity{.ts,.js}'],
    });
  });

  it('포트와 연결 풀 설정이 없으면 기본값을 사용한다', () => {
    const options = createPostgresOptions();

    expect(options.port).toBe(5432);
    expect(options.extra).toEqual({
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });
  });

  it('명시한 연결 풀 설정을 숫자로 변환한다', () => {
    const options = createPostgresOptions({
      DB_POOL_MAX: '6',
      DB_POOL_IDLE_TIMEOUT_MS: '12000',
      DB_POOL_CONNECTION_TIMEOUT_MS: '4000',
    });

    expect(options.extra).toEqual({
      max: 6,
      idleTimeoutMillis: 12000,
      connectionTimeoutMillis: 4000,
    });
  });

  it('기존의 명시적인 0 설정을 기본값으로 대체하지 않는다', () => {
    const options = createPostgresOptions({
      DB_POOL_MAX: '0',
      DB_POOL_IDLE_TIMEOUT_MS: '0',
      DB_POOL_CONNECTION_TIMEOUT_MS: '0',
    });

    expect(options.extra).toEqual({
      max: 0,
      idleTimeoutMillis: 0,
      connectionTimeoutMillis: 0,
    });
  });

  it.each([
    ['development', 'true', true],
    ['development', 'false', false],
    ['development', undefined, false],
    ['development', 'TRUE', false],
    ['production', 'true', false],
    ['test', 'true', false],
    [undefined, 'true', false],
  ])(
    '일반 모드 NODE_ENV=%s DB_SYNC=%s의 동기화 여부는 %s다',
    (environment, dbSync, expected) => {
      const options = createPostgresOptions({
        ...productionDb,
        NODE_ENV: environment,
        DB_SYNC: dbSync,
      });

      expect(options.synchronize).toBe(expected);
      expect(options.dropSchema).toBe(false);
      expect(options.migrationsRun).toBe(false);
    },
  );

  it.each([undefined, 'false'])(
    'RESTORE_MODE=%s에서는 기존 개발용 동기화와 확장 설치를 유지한다',
    (restoreMode) => {
      const options = createPostgresOptions({
        RESTORE_MODE: restoreMode,
        NODE_ENV: 'development',
        DB_SYNC: 'true',
      });

      expect(options.synchronize).toBe(true);
      expect(options.installExtensions).toBe(true);
      expect(options.extra).not.toHaveProperty('options');
    },
  );

  it.each([
    ['development', false],
    ['test', false],
    [undefined, false],
  ])('NODE_ENV=%s의 SSL 설정을 유지한다', (environment, ssl) => {
    expect(createPostgresOptions({ NODE_ENV: environment }).ssl).toEqual(ssl);
  });

  it.each([
    ['development', 'true'],
    ['development', 'false'],
    ['development', undefined],
    ['production', 'true'],
    ['test', 'true'],
    [undefined, 'true'],
  ])(
    '복원 모드 NODE_ENV=%s DB_SYNC=%s에서는 스키마 변경을 모두 차단한다',
    (environment, dbSync) => {
      const options = createPostgresOptions({
        ...productionDb,
        RESTORE_MODE: 'true',
        NODE_ENV: environment,
        DB_SYNC: dbSync,
      });

      expect(options.synchronize).toBe(false);
      expect(options.dropSchema).toBe(false);
      expect(options.migrationsRun).toBe(false);
      expect(options.installExtensions).toBe(false);
      expect(options.extra).toEqual({
        max: 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 2000,
        options:
          '-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=3000',
      });
    },
  );

  it('운영 복원 모드의 모든 풀 연결에 읽기 전용 설정과 CA 검증을 추가하고 풀 한도를 보존한다', () => {
    const options = createPostgresOptions({
      ...productionDb,
      RESTORE_MODE: 'true',
      NODE_ENV: 'production',
      DB_POOL_MAX: '3',
      DB_POOL_IDLE_TIMEOUT_MS: '1000',
      DB_POOL_CONNECTION_TIMEOUT_MS: '1500',
    });

    expect(options.ssl).toEqual({
      rejectUnauthorized: true,
      ca: testCa,
    });
    expect(options.extra).toEqual({
      max: 3,
      idleTimeoutMillis: 1000,
      connectionTimeoutMillis: 1500,
      options:
        '-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=3000',
    });
  });

  it.each(['development', 'test', undefined])(
    '운영이 아닌 복원 환경 %s에서는 기존 SSL 비활성화 설정을 유지한다',
    (environment) => {
      const options = createPostgresOptions({
        RESTORE_MODE: 'true',
        NODE_ENV: environment,
        DB_SSL_CA: testCa,
      });

      expect(options.ssl).toBe(false);
    },
  );

  it('일반 운영 앱은 CA로 검증하고 확장을 자동 설치하지 않는다', () => {
    const options = createPostgresOptions({
      ...productionDb,
      RESTORE_MODE: 'false',
      NODE_ENV: 'production',
    });

    expect(options.ssl).toEqual({ rejectUnauthorized: true, ca: testCa });
    expect(options.installExtensions).toBe(false);
    expect(options.extra).not.toHaveProperty('options');
  });

  it.each([undefined, '', '  ', 'not a PEM', 42])(
    '운영 DB 연결에 CA가 없거나 올바르지 않으면 거절한다 (%s)',
    (ca) => {
      expect(() =>
        createPostgresOptions({
          ...productionDb,
          NODE_ENV: 'production',
          DB_SSL_CA: ca,
          MIGRATION_DB_SSL_CA: testCa,
        }),
      ).toThrow('DB_SSL_CA');
    },
  );

  it.each(['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'])(
    '운영에서 %s가 없으면 PG 기본값으로 연결하지 않는다',
    (field) => {
      expect(() =>
        createPostgresOptions({
          ...productionDb,
          NODE_ENV: 'production',
          [field]: '',
        }),
      ).toThrow(field);
    },
  );

  it.each(['/tmp', 'postgres://db.loop.example'])(
    '운영 DB_HOST에 소켓 또는 URL %s를 허용하지 않는다',
    (host) => {
      expect(() =>
        createPostgresOptions({
          ...productionDb,
          NODE_ENV: 'production',
          DB_HOST: host,
        }),
      ).toThrow('DB_HOST');
    },
  );

  it.each(['', '0', '65536', '1.5', 'invalid'])(
    '운영 DB_PORT에 잘못된 값 %s를 허용하지 않는다',
    (port) => {
      expect(() =>
        createPostgresOptions({
          ...productionDb,
          NODE_ENV: 'production',
          DB_PORT: port,
        }),
      ).toThrow('DB_PORT');
    },
  );

  it.each([null, '', 'TRUE', 'false ', true, false, 1])(
    'RESTORE_MODE=%s를 일반 연결 설정으로 묵인하지 않는다',
    (restoreMode) => {
      expect(() =>
        createDatabaseOptions(createConfig({ RESTORE_MODE: restoreMode })),
      ).toThrow('RESTORE_MODE는 true 또는 false로 설정해야 합니다.');
    },
  );

  it('설정 조회 오류를 숨기거나 기본 연결로 대체하지 않는다', () => {
    const config = new ConfigService();
    const failure = new Error('설정 조회 실패');
    jest.spyOn(config, 'get').mockImplementation(() => {
      throw failure;
    });

    expect(() => createDatabaseOptions(config)).toThrow(failure);
  });
});
