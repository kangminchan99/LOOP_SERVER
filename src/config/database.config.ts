import { ConfigService } from '@nestjs/config';
import type { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { getRestoreMode } from './restore.config';

export function createDatabaseOptions(
  config: ConfigService,
): TypeOrmModuleOptions {
  const restore = getRestoreMode(config);

  return {
    type: 'postgres',
    host: config.get<string>('DB_HOST'),
    port: Number(config.get('DB_PORT') ?? 5432),
    username: config.get<string>('DB_USER'),
    password: config.get<string>('DB_PASSWORD'),
    database: config.get<string>('DB_NAME'),
    entities: [__dirname + '/../**/*.entity{.ts,.js}'],
    // 복원 검증에서는 연결만으로 스키마·확장을 변경하지 않는다.
    synchronize:
      !restore &&
      config.get<string>('NODE_ENV') === 'development' &&
      config.get<string>('DB_SYNC') === 'true',
    dropSchema: false,
    migrationsRun: false,
    installExtensions: !restore,
    ssl:
      config.get('NODE_ENV') === 'production'
        ? restore
          ? { rejectUnauthorized: true, ca: config.get<string>('DB_SSL_CA') }
          : { rejectUnauthorized: false }
        : false,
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
