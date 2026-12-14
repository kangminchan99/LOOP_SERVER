import 'reflect-metadata';
import { AdvancedConsoleLogger, type DataSource } from 'typeorm';
import { createProductionMigrationDataSource } from './production-migration.config';

class ProductionMigrationLogger extends AdvancedConsoleLogger {
  // TypeORM은 logging=false여도 마이그레이션 오류 원문을 기록할 수 있다.
  public override logMigration(): void {
    return;
  }
}

function reportFailure(step: string, error?: unknown): void {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined;
  // 연결 정보, SQL, 파라미터는 배포 로그에 남기지 않는다.
  const suffix =
    typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)
      ? ` (${code})`
      : '';
  console.error(`운영 마이그레이션 실패: ${step}${suffix}`);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  // TypeORM CLI의 --fake나 트랜잭션 설정을 이 명령에 넘기지 못하게 한다.
  if (process.argv.length !== 2) {
    reportFailure('이 명령은 추가 옵션을 받지 않습니다.');
    return;
  }

  let source: DataSource | undefined;
  let appliedCount: number | undefined;
  let step = '설정 로드 (운영 모드 및 MIGRATION_DB_* 확인)';
  try {
    source = createProductionMigrationDataSource(process.env);
    source.setOptions({ logger: new ProductionMigrationLogger(false) });
    step = 'DB 연결';
    await source.initialize();
    step = '마이그레이션 실행';
    const applied = await source.runMigrations({
      transaction: 'all',
      fake: false,
    });
    appliedCount = applied.length;
  } catch (error) {
    reportFailure(step, error);
  } finally {
    if (source?.isInitialized) {
      try {
        await source.destroy();
      } catch (error) {
        reportFailure('DB 연결 종료', error);
      }
    }
  }

  if (appliedCount !== undefined && process.exitCode !== 1) {
    console.log(`운영 마이그레이션 완료: ${appliedCount}개 적용.`);
  }
}

void main();
