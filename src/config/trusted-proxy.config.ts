import type { ConfigService } from '@nestjs/config';
import { isIP } from 'node:net';
import { getRestoreMode } from './restore.config';

export function getTrustedProxyIp(config: ConfigService): string | undefined {
  if (
    config.get<string>('NODE_ENV') !== 'production' ||
    getRestoreMode(config)
  ) {
    return undefined;
  }

  const ip = config.get<unknown>('TRUSTED_PROXY_IP');
  if (ip === undefined || ip === '') return undefined;
  if (typeof ip !== 'string' || isIP(ip) === 0) {
    throw new Error(
      'TRUSTED_PROXY_IP에는 실제 프록시 IP 주소 하나만 지정하세요.',
    );
  }
  return ip;
}
