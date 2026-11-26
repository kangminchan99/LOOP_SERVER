import { ConfigService } from '@nestjs/config';

export function getWorkersEnabled(config: ConfigService): boolean {
  const value = config.get<unknown>('WORKERS_ENABLED');

  // 누락이나 오타를 임의로 해석하지 않는다.
  if (value !== 'true' && value !== 'false') {
    throw new Error('WORKERS_ENABLED는 true 또는 false로 설정해야 합니다.');
  }

  // 환경변수는 문자열이므로 명시적으로 비교한다.
  return value === 'true';
}
