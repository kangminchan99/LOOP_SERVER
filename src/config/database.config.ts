import { ConfigService } from '@nestjs/config';
import type { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { X509Certificate } from 'node:crypto';
import { getRestoreMode } from './restore.config';

function requireProductionCa(config: ConfigService): string {
  const ca = config.get<unknown>('DB_SSL_CA');
  if (typeof ca !== 'string' || ca.trim() === '') {
    throw new Error('운영 DB 연결에는 DB_SSL_CA 인증서가 필요합니다.');
  }
  try {
    new X509Certificate(ca);
    return ca;
  } catch {
    throw new Error('DB_SSL_CA에는 유효한 PEM 인증서가 필요합니다.');
  }
}

function readDatabaseField(
  config: ConfigService,
  name: string,
  production: boolean,
): string | undefined {
  const value = config.get<string>(name);
  // 운영에서 node-postgres가 PGHOST·PGUSER 등의 기본값을 대신 읽지 못하게 한다.
  if (production && (typeof value !== 'string' || value.trim() === '')) {
    throw new Error(`운영 DB 연결에는 ${name}이(가) 필요합니다.`);
  }
  return value;
}

export function createDatabaseOptions(
  config: ConfigService,
): TypeOrmModuleOptions {
  const restore = getRestoreMode(config);
  const environment = config.get<string>('NODE_ENV');
  const production = environment === 'production';
  const ssl = production
    ? { rejectUnauthorized: true, ca: requireProductionCa(config) }
    : false;
  const host = readDatabaseField(config, 'DB_HOST', production);
  const port = Number(config.get('DB_PORT') ?? 5432);
  if (production && (host === undefined || /[\s/]/.test(host))) {
    throw new Error(
      '운영 DB_HOST에는 소켓 경로나 URL 대신 호스트를 지정하세요.',
    );
  }
  if (production && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error('운영 DB_PORT는 1~65535 사이의 정수여야 합니다.');
  }

  return {
    type: 'postgres',
    host,
    port,
    username: readDatabaseField(config, 'DB_USER', production),
    password: readDatabaseField(config, 'DB_PASSWORD', production),
    database: readDatabaseField(config, 'DB_NAME', production),
    entities: [__dirname + '/../**/*.entity{.ts,.js}'],
    // 운영·복원 검증에서는 앱 연결만으로 스키마·확장을 변경하지 않는다.
    synchronize:
      !restore &&
      environment === 'development' &&
      config.get<string>('DB_SYNC') === 'true',
    dropSchema: false,
    migrationsRun: false,
    installExtensions: !restore && !production,
    ssl,
    extra: {
      max: Number(config.get('DB_POOL_MAX') ?? 20),
      idleTimeoutMillis: Number(config.get('DB_POOL_IDLE_TIMEOUT_MS') ?? 30000),
      connectionTimeoutMillis: Number(
        config.get('DB_POOL_CONNECTION_TIMEOUT_MS') ?? 2000,
      ),
      // 풀에서 생성되는 모든 DB 연결에 읽기 전용 기본값을 적용한다.
      ...(restore
        ? {
            options:
              '-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=3000',
          }
        : {}),
    },
  };
}
