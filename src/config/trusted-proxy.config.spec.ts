import { ConfigService } from '@nestjs/config';
import { getTrustedProxyIp } from './trusted-proxy.config';

function read(settings: Record<string, unknown>) {
  const config = new ConfigService();
  jest.spyOn(config, 'get').mockImplementation((key: string) => settings[key]);
  return getTrustedProxyIp(config);
}

describe('trusted proxy configuration', () => {
  it.each(['172.30.0.1', '2001:db8::1'])(
    'uses a single verified IP in production: %s',
    (ip) => {
      expect(read({ NODE_ENV: 'production', TRUSTED_PROXY_IP: ip })).toBe(ip);
    },
  );

  it.each([undefined, ''])(
    'defaults to trusting no forwarding headers: %s',
    (ip) => {
      expect(
        read({ NODE_ENV: 'production', TRUSTED_PROXY_IP: ip }),
      ).toBeUndefined();
    },
  );

  it.each(['true', '1', 'loopback', '172.30.0.0/16', '172.30.0.1,127.0.0.1'])(
    'rejects broad or invalid settings: %s',
    (ip) => {
      expect(() =>
        read({ NODE_ENV: 'production', TRUSTED_PROXY_IP: ip }),
      ).toThrow('TRUSTED_PROXY_IP');
    },
  );

  it('does not enable proxy trust in development or restore mode', () => {
    expect(
      read({ NODE_ENV: 'development', TRUSTED_PROXY_IP: '127.0.0.1' }),
    ).toBeUndefined();
    expect(
      read({
        NODE_ENV: 'production',
        RESTORE_MODE: 'true',
        TRUSTED_PROXY_IP: '127.0.0.1',
      }),
    ).toBeUndefined();
  });
});
