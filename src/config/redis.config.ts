import type { ConfigService } from '@nestjs/config';
import type { RedisOptions } from 'ioredis';
import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';

function readOptional(config: ConfigService, name: string): string | undefined {
  const value = config.get<unknown>(name);
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name}에는 비어 있지 않은 문자열을 설정하세요.`);
  }
  return value;
}

function redactRedisAuthError(error: Error): false {
  const command = 'command' in error ? error.command : undefined;
  if (
    typeof command === 'object' &&
    command !== null &&
    'name' in command &&
    command.name === 'auth' &&
    'args' in command
  ) {
    // ioredis는 응답 오류에 AUTH 인수를 보관할 수 있다.
    command.args = [];
  }
  // 오류에 대해 추가 재연결이나 명령 재전송을 요청하지 않는다.
  return false;
}

// 캐시와 큐는 접속 정보만 공유한다. 요청 재시도 정책은 각 클라이언트가 정한다.
export function createRedisConnectionOptions(
  config: ConfigService,
): RedisOptions {
  const production = config.get<string>('NODE_ENV') === 'production';
  const host = config.getOrThrow<string>('REDIS_HOST');
  if (
    typeof host !== 'string' ||
    host === '' ||
    /[\s/]/.test(host) ||
    (host.includes(':') && isIP(host) !== 6)
  ) {
    throw new Error(
      'REDIS_HOST에는 URL이나 포트를 넣지 말고 호스트만 지정하세요.',
    );
  }

  const portInput = config.getOrThrow<string>('REDIS_PORT');
  const port = Number(portInput);
  if (!/^\d+$/.test(portInput) || port < 1 || port > 65535) {
    throw new Error('REDIS_PORT는 1~65535 사이의 정수여야 합니다.');
  }

  const mode = readOptional(config, 'REDIS_TLS');
  if (mode !== undefined && mode !== 'true' && mode !== 'false') {
    throw new Error('REDIS_TLS는 true 또는 false로 설정해야 합니다.');
  }
  if (production && mode === 'false') {
    throw new Error('운영 Redis 연결에서는 TLS를 끌 수 없습니다.');
  }
  const tls = production || mode === 'true';

  const username = readOptional(config, 'REDIS_USERNAME');
  const password = readOptional(config, 'REDIS_PASSWORD');
  if ((production || username) && password === undefined) {
    throw new Error(
      '운영 Redis 또는 ACL 사용자 연결에는 REDIS_PASSWORD가 필요합니다.',
    );
  }

  const ca = readOptional(config, 'REDIS_TLS_CA');
  if (ca !== undefined) {
    if (!tls) throw new Error('REDIS_TLS_CA를 사용하려면 TLS가 필요합니다.');
    try {
      new X509Certificate(ca);
    } catch {
      throw new Error('REDIS_TLS_CA에는 유효한 PEM 인증서가 필요합니다.');
    }
  }

  return {
    host,
    port,
    ...(username ? { username } : {}),
    ...(password ? { password, reconnectOnError: redactRedisAuthError } : {}),
    ...(tls
      ? {
          tls: {
            rejectUnauthorized: true,
            minVersion: 'TLSv1.2',
            // 관리형 Redis는 DNS 주소를 사용한다. IP 호스트에는 SNI를 보내지 않는다.
            ...(isIP(host) === 0 ? { servername: host } : {}),
            ...(ca ? { ca } : {}),
          },
        }
      : {}),
  };
}
