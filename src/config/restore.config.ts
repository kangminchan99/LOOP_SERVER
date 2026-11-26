import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const RESTORE_READ_ONLY_MESSAGE =
  '복원 검증 모드에서는 데이터 변경 요청을 처리할 수 없습니다.';

function parseRestoreMode(value: unknown): boolean {
  // 기존 실행 환경은 유지하되, 지정한 값의 오타는 거절한다.
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error('RESTORE_MODE는 true 또는 false로 설정해야 합니다.');
}

export function getRestoreMode(config: ConfigService): boolean {
  return parseRestoreMode(config.get<unknown>('RESTORE_MODE'));
}

// 잘못 조합한 복원 설정은 외부 클라이언트 초기화 전에 거절한다.
export function validateRestoreEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  const restore = parseRestoreMode(environment.RESTORE_MODE);
  if (restore) {
    if (
      environment.WORKERS_ENABLED !== 'false' ||
      environment.EXTERNAL_EFFECTS_ENABLED !== 'false'
    ) {
      throw new Error(
        'RESTORE_MODE=true에서는 WORKERS_ENABLED와 EXTERNAL_EFFECTS_ENABLED를 false로 설정해야 합니다.',
      );
    }
    if (environment.DB_SYNC !== undefined && environment.DB_SYNC !== 'false') {
      throw new Error('RESTORE_MODE=true에서는 DB_SYNC=false가 필요합니다.');
    }
    // 누락된 연결값이 셸의 PG* 기본값이나 localhost로 대체되지 않게 한다.
    for (const name of [
      'DB_HOST',
      'DB_USER',
      'DB_PASSWORD',
      'DB_NAME',
      'REDIS_HOST',
      'REDIS_PORT',
    ]) {
      const value = environment[name];
      if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`복원 검증 대상의 ${name}을 명시해야 합니다.`);
      }
    }
    for (const name of ['DB_PORT', 'REDIS_PORT']) {
      const port = Number(environment[name] ?? 5432);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`복원 검증 대상의 ${name}이 올바르지 않습니다.`);
      }
    }
    if (environment.NODE_ENV === 'production') {
      const ca = environment.DB_SSL_CA;
      if (typeof ca !== 'string' || ca.trim().length === 0) {
        throw new Error('운영 복원 검증에서는 DB_SSL_CA 인증서가 필요합니다.');
      }
    }
  }
  return environment;
}

// HTTP 이외의 큐 생산자·직접 서비스 호출에서도 변경 작업을 막는다.
export function assertRestoreWritesAllowed(config: ConfigService): void {
  if (getRestoreMode(config)) {
    throw new ServiceUnavailableException(RESTORE_READ_ONLY_MESSAGE);
  }
}
