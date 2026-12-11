import type { QueryRunner } from 'typeorm';
import {
  CreateInitialProductionSchema1796964410000,
  PRODUCTION_MIGRATIONS_TABLE,
} from './1796964410000-CreateInitialProductionSchema';

describe('운영 초기 마이그레이션', () => {
  const migration = new CreateInitialProductionSchema1796964410000();

  function createQueryRunner(isTransactionActive = true) {
    const query = jest.fn<
      Promise<unknown>,
      [sql: string, parameters?: unknown[]]
    >();
    const runner = { isTransactionActive, query } as unknown as QueryRunner;
    return { runner, query };
  }

  it('운영 이력 테이블만 허용하고 앱 테이블 15개의 정의를 한 번에 실행한다', async () => {
    const { runner, query } = createQueryRunner();
    query.mockResolvedValueOnce([{ has_existing_relations: false }]);

    await migration.up(runner);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]?.[1]).toEqual([PRODUCTION_MIGRATIONS_TABLE]);

    const sql = query.mock.calls[1]?.[0] ?? '';
    expect(sql.match(/^CREATE TABLE public\./gm)).toHaveLength(15);
    expect(sql).toContain('public.uuid_generate_v4()');
    expect(sql).toContain('UQ_user_blocks_blocker_target');
    expect(sql).toContain('UQ_user_coupons_event_user');
    expect(sql).not.toMatch(
      /coupon_migrations|notification_settings|gin_trgm_ops/,
    );
    expect(sql).not.toMatch(/^\s*(?:INSERT|COPY|DROP)\b/m);
  });

  it('트랜잭션이 없으면 DB를 조회하지 않고 중단한다', async () => {
    const { runner, query } = createQueryRunner(false);

    await expect(migration.up(runner)).rejects.toThrow('트랜잭션');

    expect(query).not.toHaveBeenCalled();
  });

  it.each([{ result: [{ has_existing_relations: true }] }, { result: [] }])(
    '기존 스키마가 있거나 상태를 확인할 수 없으면 DDL을 실행하지 않는다',
    async ({ result }) => {
      const { runner, query } = createQueryRunner();
      query.mockResolvedValueOnce(result);

      await expect(migration.up(runner)).rejects.toThrow('빈 DB');

      expect(query).toHaveBeenCalledTimes(1);
    },
  );

  it('revert 요청으로 초기 테이블을 삭제하지 않는다', async () => {
    await expect(migration.down()).rejects.toThrow('삭제할 수 없습니다');
  });
});
