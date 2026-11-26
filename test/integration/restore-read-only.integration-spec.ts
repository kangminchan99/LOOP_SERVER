import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { RestoreSafetyService } from '../../src/common/services/restore-safety.service';
import { createDatabaseOptions } from '../../src/config/database.config';

// AppModule/.env를 읽지 않고 고정된 로컬 통합 테스트 DB만 사용한다.
const database = 'loop_integration_test';
const adminUsername = 'loop_test';
const adminPassword = 'loop_test_only';
const suffix = randomUUID().replaceAll('-', '');
const schema = `restore_ro_it_${suffix}`;
const readerRole = `restore_reader_it_${suffix}`;
const readerPassword = randomBytes(32).toString('hex');

function quoteIdentifier(value: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error('통합 테스트 SQL 식별자가 안전하지 않습니다.');
  }
  return `"${value}"`;
}

const schemaSql = quoteIdentifier(schema);
const roleSql = quoteIdentifier(readerRole);
const databaseSql = quoteIdentifier(database);
const fixtureTable = `${schemaSql}."fixture"`;
const blockedTable = `${schemaSql}."blocked_ddl"`;
const initialRows = [{ id: 1, content: '복원 검증 원본' }];

function createRestoreConfig(
  username: string,
  password: string,
): ConfigService {
  return new ConfigService({
    NODE_ENV: 'test',
    RESTORE_MODE: 'true',
    DB_HOST: '127.0.0.1',
    DB_PORT: '55432',
    DB_USER: username,
    DB_PASSWORD: password,
    DB_NAME: database,
    DB_POOL_MAX: '2',
    DB_POOL_IDLE_TIMEOUT_MS: '1000',
    DB_POOL_CONNECTION_TIMEOUT_MS: '3000',
  });
}

function createRestoreDataSource(config: ConfigService): DataSource {
  const options = createDatabaseOptions(config);
  if (options.type !== 'postgres') {
    throw new Error('PostgreSQL 복원 검증 설정이 필요합니다.');
  }
  const extra: unknown = options.extra;
  if (
    typeof extra !== 'object' ||
    extra === null ||
    !('options' in extra) ||
    typeof extra.options !== 'string'
  ) {
    throw new Error('복원 검증용 연결 옵션이 필요합니다.');
  }

  return new DataSource({
    ...options,
    type: 'postgres',
    entities: [],
    installExtensions: false,
    synchronize: false,
    extra: {
      ...extra,
      options: `${extra.options} -c search_path=${schema}`,
    },
  });
}

describe('복원 검증 PostgreSQL 읽기 전용 설정 + 전용 계정 통합', () => {
  let adminDataSource: DataSource;
  let readonlyDataSource: DataSource;
  let privilegedReadonlyDataSource: DataSource;
  let readonlyConfig: ConfigService;
  let privilegedConfig: ConfigService;
  let schemaCreated = false;
  let roleCreated = false;

  beforeAll(async () => {
    adminDataSource = new DataSource({
      type: 'postgres',
      host: '127.0.0.1',
      port: 55432,
      username: adminUsername,
      password: adminPassword,
      database,
      entities: [],
      synchronize: false,
      dropSchema: false,
      migrationsRun: false,
      installExtensions: false,
      extra: {
        max: 1,
        connectionTimeoutMillis: 3000,
        options: '-c statement_timeout=5000 -c lock_timeout=3000',
      },
    });
    await adminDataSource.initialize();
    expect(
      await adminDataSource.query<unknown>(
        'SELECT current_database() AS database, current_user AS username',
      ),
    ).toEqual([{ database, username: adminUsername }]);

    // 생성 성공을 기록한 자기 스키마·역할만 정리한다.
    await adminDataSource.query(`CREATE SCHEMA ${schemaSql}`);
    schemaCreated = true;
    await adminDataSource.query(
      `CREATE TABLE ${fixtureTable} (id integer PRIMARY KEY, content text NOT NULL)`,
    );
    await adminDataSource.query(
      `INSERT INTO ${fixtureTable} (id, content) VALUES ($1, $2)`,
      [initialRows[0].id, initialRows[0].content],
    );
    await adminDataSource.query(
      `CREATE ROLE ${roleSql} LOGIN PASSWORD '${readerPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`,
    );
    roleCreated = true;
    await adminDataSource.query(
      `GRANT CONNECT ON DATABASE ${databaseSql} TO ${roleSql}`,
    );
    await adminDataSource.query(
      `GRANT USAGE ON SCHEMA ${schemaSql} TO ${roleSql}`,
    );
    await adminDataSource.query(
      `GRANT SELECT ON TABLE ${fixtureTable} TO ${roleSql}`,
    );

    readonlyConfig = createRestoreConfig(readerRole, readerPassword);
    readonlyDataSource = createRestoreDataSource(readonlyConfig);
    await readonlyDataSource.initialize();
    // 관리자도 별도 읽기 전용 연결로만 시작 검사를 실행한다.
    privilegedConfig = createRestoreConfig(adminUsername, adminPassword);
    privilegedReadonlyDataSource = createRestoreDataSource(privilegedConfig);
    await privilegedReadonlyDataSource.initialize();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    try {
      try {
        if (readonlyDataSource?.isInitialized) {
          await readonlyDataSource.destroy();
        }
      } finally {
        if (privilegedReadonlyDataSource?.isInitialized) {
          await privilegedReadonlyDataSource.destroy();
        }
      }
    } finally {
      try {
        if (adminDataSource?.isInitialized) {
          try {
            if (schemaCreated) {
              await adminDataSource.query(`DROP SCHEMA ${schemaSql} CASCADE`);
            }
          } finally {
            if (roleCreated) {
              await adminDataSource.query(
                `REVOKE CONNECT ON DATABASE ${databaseSql} FROM ${roleSql}`,
              );
              await adminDataSource.query(`DROP ROLE ${roleSql}`);
            }
          }
        }
      } finally {
        if (adminDataSource?.isInitialized) await adminDataSource.destroy();
      }
    }
  });

  async function expectFixtureUnchanged(): Promise<void> {
    expect(
      await adminDataSource.query<unknown>(
        `SELECT id, content FROM ${fixtureTable} ORDER BY id`,
      ),
    ).toEqual(initialRows);
  }

  it('실제 연결에 복원 모드 읽기 전용·타임아웃·검색 경로를 적용한다', async () => {
    expect(
      await readonlyDataSource.query<unknown>(`
        SELECT current_database() AS database, current_user AS username,
          current_schema() AS schema,
          current_setting('default_transaction_read_only') AS default_read_only,
          current_setting('transaction_read_only') AS transaction_read_only,
          current_setting('statement_timeout') AS statement_timeout,
          current_setting('lock_timeout') AS lock_timeout
      `),
    ).toEqual([
      {
        database,
        username: readerRole,
        schema,
        default_read_only: 'on',
        transaction_read_only: 'on',
        statement_timeout: '30s',
        lock_timeout: '3s',
      },
    ]);
    expect(readonlyDataSource.options).toMatchObject({
      entities: [],
      synchronize: false,
      dropSchema: false,
      migrationsRun: false,
      installExtensions: false,
    });
  });

  it('전용 계정은 격리된 원본 데이터를 조회할 수 있다', async () => {
    expect(
      await readonlyDataSource.query<unknown>(
        'SELECT id, content FROM fixture ORDER BY id',
      ),
    ).toEqual(initialRows);
  });

  it('INSERT·UPDATE·DELETE·DDL을 거절하고 원본을 보존한다', async () => {
    const statements = [
      `INSERT INTO ${fixtureTable} (id, content) VALUES (2, '금지')`,
      `UPDATE ${fixtureTable} SET content = '금지' WHERE id = 1`,
      `DELETE FROM ${fixtureTable} WHERE id = 1`,
      `CREATE TABLE ${blockedTable} (id integer)`,
    ];

    for (const statement of statements) {
      await expect(readonlyDataSource.query(statement)).rejects.toHaveProperty(
        'driverError.code',
        expect.stringMatching(/^(25006|42501)$/),
      );
      await expectFixtureUnchanged();
    }
    expect(
      await adminDataSource.query<unknown>(
        'SELECT to_regclass($1) AS created_table',
        [`${schema}.blocked_ddl`],
      ),
    ).toEqual([{ created_table: null }]);
  });

  it('실제 안전 검사 SQL은 읽기 전용 전용 계정의 시작을 허용한다', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const safety = new RestoreSafetyService(readonlyConfig, readonlyDataSource);

    await expect(safety.onModuleInit()).resolves.toBeUndefined();
  });

  it('기본 읽기 전용이 켜져도 권한이 높은 관리자의 시작은 거절한다', async () => {
    expect(
      await privilegedReadonlyDataSource.query<unknown>(
        "SELECT current_setting('default_transaction_read_only') AS read_only",
      ),
    ).toEqual([{ read_only: 'on' }]);
    const safety = new RestoreSafetyService(
      privilegedConfig,
      privilegedReadonlyDataSource,
    );

    await expect(safety.onModuleInit()).rejects.toThrow(
      '복원 검증 DB의 읽기 전용 설정과 전용 계정 권한을 확인하세요.',
    );
    await expectFixtureUnchanged();
  });

  it('트랜잭션 읽기 전용을 수동 해제해도 전용 계정 권한이 쓰기를 막는다', async () => {
    const runner = readonlyDataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction();
      await runner.query('SET TRANSACTION READ WRITE');
      const state: unknown = await runner.query(
        "SELECT current_setting('transaction_read_only') AS read_only",
      );
      expect(state).toEqual([{ read_only: 'off' }]);
      await expect(
        runner.query(
          `INSERT INTO ${fixtureTable} (id, content) VALUES (2, '금지')`,
        ),
      ).rejects.toMatchObject({ driverError: { code: '42501' } });
    } finally {
      try {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
      } finally {
        await runner.release();
      }
    }

    expect(
      await readonlyDataSource.query<unknown>(
        "SELECT current_setting('transaction_read_only') AS read_only",
      ),
    ).toEqual([{ read_only: 'on' }]);
    await expectFixtureUnchanged();
  });
});
