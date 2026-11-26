import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import {
  RESTORE_DATABASE_SAFETY_SQL,
  RestoreSafetyService,
} from './restore-safety.service';

const SAFE_ROW = {
  default_read_only: 'on',
  transaction_read_only: 'on',
  elevated_role: false,
  database_create: false,
  writable_schemas: false,
  writable_tables: false,
  writable_sequences: false,
};

const UNSAFE_DATABASE_MESSAGE =
  '복원 검증 DB의 읽기 전용 설정과 전용 계정 권한을 확인하세요. 서버 시작을 중단합니다.';

function createService(restoreMode: unknown, result: unknown = [SAFE_ROW]) {
  const config = new ConfigService();
  const get = jest.spyOn(config, 'get').mockImplementation((key: string) => {
    if (key !== 'RESTORE_MODE') {
      throw new Error(`예상하지 않은 설정 조회: ${key}`);
    }
    return restoreMode;
  });
  const query = jest.fn<Promise<unknown>, [string]>().mockResolvedValue(result);
  const dataSource = { query } as unknown as DataSource;

  return { service: new RestoreSafetyService(config, dataSource), get, query };
}

describe('복원 검증 DB 기동 안전 검사', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, 'false'])(
    'RESTORE_MODE=%s에서는 기존 기동을 유지하고 DB를 조회하지 않는다',
    async (restoreMode) => {
      const { service, get, query } = createService(restoreMode);

      await expect(service.onModuleInit()).resolves.toBeUndefined();
      expect(get).toHaveBeenCalledWith('RESTORE_MODE');
      expect(query).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('읽기 전용 설정 두 개와 권한 다섯 개가 모두 안전한 경우에만 기동한다', async () => {
    const { service, query } = createService('true');

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledWith(RESTORE_DATABASE_SAFETY_SQL);
    expect(query).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      '복원 검증 모드: 읽기 전용 DB와 변경 요청 차단을 사용합니다.',
    );
  });

  it('실제 쓰기를 시도하지 않고 현재 연결의 설정과 권한을 SELECT로 검사한다', () => {
    expect(RESTORE_DATABASE_SAFETY_SQL.trim()).toMatch(/^SELECT\b/);
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain(
      "current_setting('default_transaction_read_only')",
    );
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain(
      "current_setting('transaction_read_only')",
    );
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain('rolname = current_user');
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain(
      "has_database_privilege(current_user, current_database(), 'CREATE')",
    );
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain('has_table_privilege(');
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain('has_sequence_privilege(');
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain(
      "has_schema_privilege(current_user, n.oid, 'CREATE')",
    );
    expect(RESTORE_DATABASE_SAFETY_SQL).toContain("n.nspname !~ '^pg_'");
    expect(RESTORE_DATABASE_SAFETY_SQL).not.toContain("NOT LIKE 'pg_%'");

    // 권한 이름인 문자열 리터럴은 실제 실행문과 구분한다.
    const executableSql = RESTORE_DATABASE_SAFETY_SQL.replace(
      /'(?:''|[^'])*'/g,
      "''",
    );
    expect(executableSql).not.toMatch(
      /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|GRANT|REVOKE|SET|COPY|DO|CALL)\b/i,
    );
  });

  it.each(['default_read_only', 'transaction_read_only'])(
    '%s는 정확히 문자열 on이어야 한다',
    async (field) => {
      for (const value of ['off', 'ON', 'true', '', true, false, 1, null, {}]) {
        const { service, query } = createService('true', [
          { ...SAFE_ROW, [field]: value },
        ]);

        await expect(service.onModuleInit()).rejects.toThrow(
          UNSAFE_DATABASE_MESSAGE,
        );
        expect(query).toHaveBeenCalledWith(RESTORE_DATABASE_SAFETY_SQL);
      }
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each([
    'elevated_role',
    'database_create',
    'writable_schemas',
    'writable_tables',
    'writable_sequences',
  ])('%s는 정확히 boolean false여야 한다', async (field) => {
    for (const value of [true, 'false', 'f', 'true', '', 0, 1, null, {}]) {
      const { service } = createService('true', [
        { ...SAFE_ROW, [field]: value },
      ]);

      await expect(service.onModuleInit()).rejects.toThrow(
        UNSAFE_DATABASE_MESSAGE,
      );
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(Object.keys(SAFE_ROW))(
    '%s가 누락되면 기동을 중단한다',
    async (field) => {
      const row: Record<string, unknown> = { ...SAFE_ROW };
      delete row[field];
      const { service } = createService('true', [row]);

      await expect(service.onModuleInit()).rejects.toThrow(
        UNSAFE_DATABASE_MESSAGE,
      );
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(Object.keys(SAFE_ROW))(
    '%s가 undefined이면 기동을 중단한다',
    async (field) => {
      const { service } = createService('true', [
        { ...SAFE_ROW, [field]: undefined },
      ]);

      await expect(service.onModuleInit()).rejects.toThrow(
        UNSAFE_DATABASE_MESSAGE,
      );
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each<{ result: unknown }>([
    { result: null },
    { result: {} },
    { result: SAFE_ROW },
    { result: 'on' },
    { result: false },
    { result: [] },
    { result: [SAFE_ROW, SAFE_ROW] },
    { result: [null] },
    { result: [undefined] },
    { result: [{}] },
    { result: [[]] },
    { result: ['on'] },
    { result: [false] },
    { result: [0] },
  ])(
    '결과 형식이 잘못되거나 한 행이 아니면 거절한다: $result',
    async ({ result }) => {
      const { service, query } = createService('true', result);

      await expect(service.onModuleInit()).rejects.toThrow(
        UNSAFE_DATABASE_MESSAGE,
      );
      expect(query).toHaveBeenCalledWith(RESTORE_DATABASE_SAFETY_SQL);
      expect(query).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('DB 조회 오류를 숨기지 않고 기동 실패로 전달한다', async () => {
    const { service, query } = createService('true');
    const failure = new Error('격리 DB 조회 실패');
    query.mockRejectedValue(failure);

    await expect(service.onModuleInit()).rejects.toBe(failure);
    expect(query).toHaveBeenCalledWith(RESTORE_DATABASE_SAFETY_SQL);
    expect(query).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('DB가 결과를 반환하지 않으면 기동을 중단한다', async () => {
    const { service, query } = createService('true');
    query.mockResolvedValue(undefined);

    await expect(service.onModuleInit()).rejects.toThrow(
      UNSAFE_DATABASE_MESSAGE,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('복원 모드 설정 오류를 일반 모드로 처리하지 않는다', async () => {
    const { service, query } = createService('TRUE');

    await expect(service.onModuleInit()).rejects.toThrow(
      'RESTORE_MODE는 true 또는 false로 설정해야 합니다.',
    );
    expect(query).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('설정 조회 오류를 숨기지 않고 DB 조회 전에 중단한다', async () => {
    const { service, get, query } = createService('true');
    const failure = new Error('설정 조회 실패');
    get.mockImplementation(() => {
      throw failure;
    });

    await expect(service.onModuleInit()).rejects.toBe(failure);
    expect(query).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});
