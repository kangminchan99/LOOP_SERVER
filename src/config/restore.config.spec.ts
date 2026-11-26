import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  assertRestoreWritesAllowed,
  getRestoreMode,
  RESTORE_READ_ONLY_MESSAGE,
  validateRestoreEnvironment,
} from './restore.config';

function createConfig(value: unknown) {
  const config = new ConfigService();
  const get = jest.spyOn(config, 'get').mockImplementation((key: string) => {
    if (key !== 'RESTORE_MODE') {
      throw new Error(`예상하지 않은 설정 조회: ${key}`);
    }
    return value;
  });
  return { config, get };
}

describe('복원 검증 모드 설정', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('getRestoreMode', () => {
    it.each([
      [undefined, false],
      ['false', false],
      ['true', true],
    ])('RESTORE_MODE=%s를 boolean %s로 변환한다', (value, expected) => {
      const { config, get } = createConfig(value);

      expect(getRestoreMode(config)).toBe(expected);
      expect(get).toHaveBeenCalledWith('RESTORE_MODE');
      expect(get).toHaveBeenCalledTimes(1);
    });

    it.each<{ value: unknown }>([
      { value: null },
      { value: '' },
      { value: ' ' },
      { value: '\t\n' },
      { value: 'TRUE' },
      { value: 'FALSE' },
      { value: 'True' },
      { value: 'False' },
      { value: ' true' },
      { value: 'true ' },
      { value: ' false' },
      { value: 'false ' },
      { value: 'yes' },
      { value: 'no' },
      { value: '1' },
      { value: '0' },
      { value: true },
      { value: false },
      { value: 1 },
      { value: 0 },
      { value: {} },
      { value: [] },
    ])('명시한 잘못된 값 $value는 거절한다', ({ value }) => {
      const { config, get } = createConfig(value);

      expect(() => getRestoreMode(config)).toThrow(
        'RESTORE_MODE는 true 또는 false로 설정해야 합니다.',
      );
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('설정 조회 자체의 오류를 숨기지 않는다', () => {
      const config = new ConfigService();
      const failure = new Error('설정 조회 실패');
      jest.spyOn(config, 'get').mockImplementation(() => {
        throw failure;
      });

      expect(() => getRestoreMode(config)).toThrow(failure);
    });
  });

  describe('validateRestoreEnvironment', () => {
    const safeEnvironment = {
      RESTORE_MODE: 'true',
      WORKERS_ENABLED: 'false',
      EXTERNAL_EFFECTS_ENABLED: 'false',
      DB_HOST: 'isolated-restore-db',
      DB_USER: 'restore-reader',
      DB_PASSWORD: 'test-only-password',
      DB_NAME: 'restored-loop',
      REDIS_HOST: 'isolated-restore-redis',
      REDIS_PORT: '6379',
    };

    it.each([undefined, 'false'])(
      '복원 모드에서 DB_SYNC=%s와 비활성화된 부작용 설정을 허용한다',
      (dbSync) => {
        const environment = {
          ...safeEnvironment,
          DB_SYNC: dbSync,
          DB_HOST: 'isolated-restore-db',
        };

        expect(validateRestoreEnvironment(environment)).toBe(environment);
        expect(environment).toEqual({
          ...safeEnvironment,
          DB_SYNC: dbSync,
          DB_HOST: 'isolated-restore-db',
        });
      },
    );

    it.each([
      ['false', 'false', true],
      ['false', 'true', false],
      ['true', 'false', false],
      ['true', 'true', false],
      [undefined, 'false', false],
      ['false', undefined, false],
      [undefined, undefined, false],
    ])(
      '복원 모드 WORKERS_ENABLED=%s EXTERNAL_EFFECTS_ENABLED=%s의 허용 여부는 %s다',
      (workersEnabled, externalEffectsEnabled, allowed) => {
        const environment = {
          ...safeEnvironment,
          WORKERS_ENABLED: workersEnabled,
          EXTERNAL_EFFECTS_ENABLED: externalEffectsEnabled,
        };

        if (allowed) {
          expect(validateRestoreEnvironment(environment)).toBe(environment);
        } else {
          expect(() => validateRestoreEnvironment(environment)).toThrow(
            'RESTORE_MODE=true에서는 WORKERS_ENABLED와 EXTERNAL_EFFECTS_ENABLED를 false로 설정해야 합니다.',
          );
        }
      },
    );

    it.each(['WORKERS_ENABLED', 'EXTERNAL_EFFECTS_ENABLED'])(
      '%s는 문자열 false만 허용한다',
      (key) => {
        for (const value of [null, '', 'FALSE', ' false', 'false ', false, 0]) {
          expect(() =>
            validateRestoreEnvironment({ ...safeEnvironment, [key]: value }),
          ).toThrow(
            'RESTORE_MODE=true에서는 WORKERS_ENABLED와 EXTERNAL_EFFECTS_ENABLED를 false로 설정해야 합니다.',
          );
        }
      },
    );

    it.each<{ value: unknown }>([
      { value: 'true' },
      { value: null },
      { value: '' },
      { value: 'FALSE' },
      { value: 'false ' },
      { value: false },
      { value: true },
      { value: 0 },
      { value: 1 },
    ])('복원 모드에서 DB_SYNC=$value를 거절한다', ({ value }) => {
      expect(() =>
        validateRestoreEnvironment({ ...safeEnvironment, DB_SYNC: value }),
      ).toThrow('RESTORE_MODE=true에서는 DB_SYNC=false가 필요합니다.');
    });

    it.each([
      'DB_HOST',
      'DB_USER',
      'DB_PASSWORD',
      'DB_NAME',
      'REDIS_HOST',
      'REDIS_PORT',
    ])('복원 대상의 %s가 누락되면 기본 연결로 대체하지 않는다', (name) => {
      const environment: Record<string, unknown> = { ...safeEnvironment };
      delete environment[name];

      expect(() => validateRestoreEnvironment(environment)).toThrow(
        `복원 검증 대상의 ${name}을 명시해야 합니다.`,
      );
    });

    it.each([
      'DB_HOST',
      'DB_USER',
      'DB_PASSWORD',
      'DB_NAME',
      'REDIS_HOST',
      'REDIS_PORT',
    ])('복원 대상의 %s는 비어 있지 않은 문자열이어야 한다', (name) => {
      for (const value of [
        undefined,
        null,
        '',
        ' ',
        '\t\n',
        false,
        true,
        0,
        {},
      ]) {
        expect(() =>
          validateRestoreEnvironment({ ...safeEnvironment, [name]: value }),
        ).toThrow(`복원 검증 대상의 ${name}을 명시해야 합니다.`);
      }
    });

    it.each(['DB_PORT', 'REDIS_PORT'])(
      '복원 대상의 %s는 1부터 65535까지의 정수여야 한다',
      (name) => {
        for (const value of [
          '0',
          '-1',
          '65536',
          '1.5',
          'NaN',
          'Infinity',
          'bad',
        ]) {
          expect(() =>
            validateRestoreEnvironment({ ...safeEnvironment, [name]: value }),
          ).toThrow(`복원 검증 대상의 ${name}이 올바르지 않습니다.`);
        }
      },
    );

    it.each(['', ' ', '\t\n'])(
      '복원 DB_PORT=%s는 누락된 기본 포트로 처리하지 않는다',
      (value) => {
        expect(() =>
          validateRestoreEnvironment({ ...safeEnvironment, DB_PORT: value }),
        ).toThrow('복원 검증 대상의 DB_PORT이 올바르지 않습니다.');
      },
    );

    it.each(['1', '5432', '65535'])(
      '복원 대상은 유효한 정수 포트 %s를 변경 없이 전달한다',
      (port) => {
        const environment = {
          ...safeEnvironment,
          DB_PORT: port,
          REDIS_PORT: port,
        };

        expect(validateRestoreEnvironment(environment)).toBe(environment);
        expect(environment.DB_PORT).toBe(port);
        expect(environment.REDIS_PORT).toBe(port);
      },
    );

    it.each<{ value: unknown }>([
      { value: undefined },
      { value: null },
      { value: '' },
      { value: ' ' },
      { value: '\t\n' },
      { value: true },
      { value: false },
      { value: 1 },
      { value: {} },
      { value: [] },
    ])('운영 복원에서는 잘못된 DB_SSL_CA=$value를 거절한다', ({ value }) => {
      expect(() =>
        validateRestoreEnvironment({
          ...safeEnvironment,
          NODE_ENV: 'production',
          DB_SSL_CA: value,
        }),
      ).toThrow('운영 복원 검증에서는 DB_SSL_CA 인증서가 필요합니다.');
    });

    it('운영 복원에서는 명시된 CA 인증서 값을 변경하지 않는다', () => {
      const environment = {
        ...safeEnvironment,
        NODE_ENV: 'production',
        DB_SSL_CA: 'test-restore-ca',
      };

      expect(validateRestoreEnvironment(environment)).toBe(environment);
      expect(environment.DB_SSL_CA).toBe('test-restore-ca');
    });

    it.each(['development', 'test', undefined])(
      '운영이 아닌 복원 환경 %s에서는 CA 인증서가 필수가 아니다',
      (environment) => {
        expect(() =>
          validateRestoreEnvironment({
            ...safeEnvironment,
            NODE_ENV: environment,
          }),
        ).not.toThrow();
      },
    );

    it.each([undefined, 'false'])(
      '일반 운영 모드 RESTORE_MODE=%s에서는 기존 CA 미설정을 허용한다',
      (restoreMode) => {
        expect(() =>
          validateRestoreEnvironment({
            RESTORE_MODE: restoreMode,
            NODE_ENV: 'production',
          }),
        ).not.toThrow();
      },
    );

    it.each([undefined, 'false'])(
      'RESTORE_MODE=%s에서는 기존 환경의 다른 설정을 바꾸지 않는다',
      (restoreMode) => {
        const environment = {
          RESTORE_MODE: restoreMode,
          WORKERS_ENABLED: 'true',
          EXTERNAL_EFFECTS_ENABLED: 'true',
          DB_SYNC: 'true',
          OTHER_VALUE: 'preserved',
        };

        expect(validateRestoreEnvironment(environment)).toBe(environment);
        expect(environment).toEqual({
          RESTORE_MODE: restoreMode,
          WORKERS_ENABLED: 'true',
          EXTERNAL_EFFECTS_ENABLED: 'true',
          DB_SYNC: 'true',
          OTHER_VALUE: 'preserved',
        });
        expect(
          validateRestoreEnvironment({ RESTORE_MODE: restoreMode }),
        ).toEqual({ RESTORE_MODE: restoreMode });
      },
    );

    it.each([null, '', 'TRUE', true, false, 1])(
      'RESTORE_MODE=%s는 부작용 설정이 안전해도 기동을 거절한다',
      (restoreMode) => {
        expect(() =>
          validateRestoreEnvironment({
            ...safeEnvironment,
            RESTORE_MODE: restoreMode,
          }),
        ).toThrow('RESTORE_MODE는 true 또는 false로 설정해야 합니다.');
      },
    );
  });

  describe('assertRestoreWritesAllowed', () => {
    it('복원 모드에서는 직접 변경 요청도 503과 공통 메시지로 거절한다', () => {
      const { config, get } = createConfig('true');
      let caught: unknown;

      try {
        assertRestoreWritesAllowed(config);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ServiceUnavailableException);
      if (!(caught instanceof ServiceUnavailableException)) {
        throw new Error('503 복원 모드 예외가 필요합니다.');
      }
      expect(caught.getStatus()).toBe(503);
      expect(caught.getResponse()).toMatchObject({
        statusCode: 503,
        message: RESTORE_READ_ONLY_MESSAGE,
      });
      expect(get).toHaveBeenCalledWith('RESTORE_MODE');
    });

    it.each([undefined, 'false'])(
      'RESTORE_MODE=%s에서는 기존 변경 요청을 허용한다',
      (restoreMode) => {
        expect(() =>
          assertRestoreWritesAllowed(createConfig(restoreMode).config),
        ).not.toThrow();
      },
    );

    it('잘못된 복원 모드 설정을 일반 실행으로 처리하지 않는다', () => {
      expect(() =>
        assertRestoreWritesAllowed(createConfig('TRUE').config),
      ).toThrow('RESTORE_MODE는 true 또는 false로 설정해야 합니다.');
    });
  });
});
