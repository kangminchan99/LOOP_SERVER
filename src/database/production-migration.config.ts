import { X509Certificate } from 'node:crypto';
import { DataSource, type DataSourceOptions } from 'typeorm';
import {
  CreateInitialProductionSchema1796964410000,
  PRODUCTION_MIGRATIONS_TABLE,
} from './production-migrations/1796964410000-CreateInitialProductionSchema';

function requireEnv(environment: NodeJS.ProcessEnv, name: string): string {
  const value = environment[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`${name}을 명시해야 합니다.`);
  }
  return value;
}

export function createProductionMigrationOptions(
  environment: NodeJS.ProcessEnv,
): DataSourceOptions {
  if (environment.NODE_ENV !== 'production') {
    throw new Error('운영 마이그레이션에는 NODE_ENV=production이 필요합니다.');
  }
  if (
    environment.RESTORE_MODE !== undefined &&
    environment.RESTORE_MODE !== 'false'
  ) {
    throw new Error(
      '복원 검증 환경에서는 운영 마이그레이션을 실행하지 않습니다.',
    );
  }
  if (environment.DB_SYNC !== undefined && environment.DB_SYNC !== 'false') {
    throw new Error('운영 마이그레이션에는 DB_SYNC=false가 필요합니다.');
  }

  // 앱 DB_*나 PostgreSQL 기본값으로 다른 DB에 접속하지 않는다.
  const host = requireEnv(environment, 'MIGRATION_DB_HOST');
  if (/[\s/]/.test(host)) {
    throw new Error(
      'MIGRATION_DB_HOST에는 소켓 경로나 URL 대신 호스트를 지정하세요.',
    );
  }
  const portInput = requireEnv(environment, 'MIGRATION_DB_PORT');
  const port = Number(portInput);
  if (!/^\d+$/.test(portInput) || port < 1 || port > 65535) {
    throw new Error('MIGRATION_DB_PORT는 1~65535 사이의 정수여야 합니다.');
  }

  const username = requireEnv(environment, 'MIGRATION_DB_USER');
  const password = requireEnv(environment, 'MIGRATION_DB_PASSWORD');
  const database = requireEnv(environment, 'MIGRATION_DB_NAME');
  const ca = requireEnv(environment, 'MIGRATION_DB_SSL_CA');
  try {
    new X509Certificate(ca);
  } catch {
    throw new Error('MIGRATION_DB_SSL_CA에는 유효한 PEM 인증서가 필요합니다.');
  }

  return {
    type: 'postgres',
    host,
    port,
    username,
    password,
    database,
    ssl: { ca, rejectUnauthorized: true },
    schema: 'public',
    entities: [],
    migrations: [CreateInitialProductionSchema1796964410000],
    migrationsTableName: PRODUCTION_MIGRATIONS_TABLE,
    migrationsTransactionMode: 'all',
    synchronize: false,
    dropSchema: false,
    migrationsRun: false,
    installExtensions: false,
    poolSize: 1,
    connectTimeoutMS: 5000,
  };
}

export function createProductionMigrationDataSource(
  environment: NodeJS.ProcessEnv,
): DataSource {
  return new DataSource(createProductionMigrationOptions(environment));
}
