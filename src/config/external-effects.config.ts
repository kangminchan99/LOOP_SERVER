import { ConfigService } from '@nestjs/config';

export function getExternalEffectsEnabled(config: ConfigService): boolean {
  const value = config.get<unknown>('EXTERNAL_EFFECTS_ENABLED');

  // 누락·오타를 허용하지 않는다.
  if (value !== 'true' && value !== 'false') {
    throw new Error(
      'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.',
    );
  }

  return value === 'true';
}
