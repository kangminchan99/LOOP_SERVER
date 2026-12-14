import { rootCertificates } from 'node:tls';
import {
  createProductionMigrationDataSource,
  createProductionMigrationOptions,
} from './production-migration.config';
import {
  CreateInitialProductionSchema1796964410000,
  PRODUCTION_MIGRATIONS_TABLE,
} from './production-migrations/1796964410000-CreateInitialProductionSchema';

const env: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  DB_SYNC: 'false',
  RESTORE_MODE: 'false',
  MIGRATION_DB_HOST: 'db.loop.example',
  MIGRATION_DB_PORT: '5432',
  MIGRATION_DB_USER: 'loop_migrator',
  MIGRATION_DB_PASSWORD: ' only-a-test-value ',
  MIGRATION_DB_NAME: 'loop',
  MIGRATION_DB_SSL_CA: rootCertificates[0],
};

describe('운영 마이그레이션 DataSource 설정', () => {
  it('DataSource 생성만으로 DB에 연결하지 않는다', () => {
    expect(createProductionMigrationDataSource(env).isInitialized).toBe(false);
  });

  it('전용 환경변수와 TLS를 사용하고 운영 마이그레이션만 등록한다', () => {
    const options = createProductionMigrationOptions({
      ...env,
      DB_HOST: 'localhost',
      DB_USER: 'runtime_user',
    });
    expect(options).toMatchObject({
      type: 'postgres',
      host: env.MIGRATION_DB_HOST,
      port: 5432,
      username: env.MIGRATION_DB_USER,
      password: env.MIGRATION_DB_PASSWORD,
      database: env.MIGRATION_DB_NAME,
      ssl: { ca: env.MIGRATION_DB_SSL_CA, rejectUnauthorized: true },
      schema: 'public',
      entities: [],
      migrations: [CreateInitialProductionSchema1796964410000],
      migrationsTableName: PRODUCTION_MIGRATIONS_TABLE,
      migrationsTransactionMode: 'all',
      synchronize: false,
      migrationsRun: false,
      dropSchema: false,
      installExtensions: false,
    });
  });

  it.each(['development', 'test', undefined])(
    'NODE_ENV가 %s이면 실행하지 않는다',
    (NODE_ENV) => {
      expect(() =>
        createProductionMigrationOptions({ ...env, NODE_ENV }),
      ).toThrow('NODE_ENV=production');
    },
  );

  it.each(['true', 'typo'])('RESTORE_MODE=%s를 거절한다', (RESTORE_MODE) => {
    expect(() =>
      createProductionMigrationOptions({ ...env, RESTORE_MODE }),
    ).toThrow('복원 검증 환경');
  });

  it('DB_SYNC=true를 거절한다', () => {
    expect(() =>
      createProductionMigrationOptions({ ...env, DB_SYNC: 'true' }),
    ).toThrow('DB_SYNC=false');
  });

  it.each([
    'MIGRATION_DB_HOST',
    'MIGRATION_DB_PORT',
    'MIGRATION_DB_USER',
    'MIGRATION_DB_PASSWORD',
    'MIGRATION_DB_NAME',
    'MIGRATION_DB_SSL_CA',
  ])('%s가 비어 있으면 앱 환경변수로 대체하지 않는다', (key) => {
    expect(() =>
      createProductionMigrationOptions({
        ...env,
        DB_HOST: 'localhost',
        DB_PORT: '5432',
        DB_USER: 'app_user',
        DB_PASSWORD: 'test-only',
        DB_NAME: 'app_db',
        DB_SSL_CA: rootCertificates[0],
        [key]: '',
      }),
    ).toThrow(key);
  });

  it.each(['0', '65536', '1.5', '1e3'])('%s 포트를 거절한다', (port) => {
    expect(() =>
      createProductionMigrationOptions({ ...env, MIGRATION_DB_PORT: port }),
    ).toThrow('MIGRATION_DB_PORT');
  });

  it.each(['/tmp', 'postgres://db.loop.example'])(
    '%s 형식의 호스트를 거절한다',
    (host) => {
      expect(() =>
        createProductionMigrationOptions({ ...env, MIGRATION_DB_HOST: host }),
      ).toThrow('MIGRATION_DB_HOST');
    },
  );

  it('잘못된 CA를 거절하고 TLS 검증을 끄지 않는다', () => {
    expect(() =>
      createProductionMigrationOptions({
        ...env,
        MIGRATION_DB_SSL_CA: 'not pem',
      }),
    ).toThrow('MIGRATION_DB_SSL_CA');
  });
});
