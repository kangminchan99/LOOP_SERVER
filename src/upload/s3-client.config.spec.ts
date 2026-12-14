import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { fromInstanceMetadata } from '@aws-sdk/credential-providers';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ConfigService } from '@nestjs/config';
import { createS3StorageOptions } from './s3-client.config';

jest.mock('@aws-sdk/credential-providers', () => ({
  fromInstanceMetadata: jest.fn(),
}));

const roleKeys = {
  accessKeyId: 'test-role-key',
  secretAccessKey: 'test-role-secret',
  sessionToken: 'test-role-token',
};
const restoreKeys = {
  RESTORE_S3_ACCESS_KEY_ID: 'isolated-test-key',
  RESTORE_S3_SECRET_ACCESS_KEY: 'isolated-test-secret',
  RESTORE_S3_SESSION_TOKEN: 'isolated-test-token',
};
const basic = { AWS_REGION: 'ap-northeast-2', AWS_S3_BUCKET: 'loop-test-only' };

function config(values: Record<string, string> = {}): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('S3 환경별 인증', () => {
  const fromImds = jest.mocked(fromInstanceMetadata);
  const loadRole = jest.fn(() => Promise.resolve(roleKeys));

  beforeEach(() => {
    fromImds.mockReset().mockReturnValue(loadRole);
    loadRole.mockClear();
  });

  it('일반 운영은 IMDSv2 공급자만 쓰고 클라이언트 설정 시 IMDS에 요청하지 않는다', () => {
    const options = createS3StorageOptions(
      config({ ...basic, NODE_ENV: 'production' }),
    );

    expect(options).toEqual({
      bucket: basic.AWS_S3_BUCKET,
      client: { region: basic.AWS_REGION, credentials: loadRole },
    });
    expect(fromImds).toHaveBeenCalledWith({
      ec2MetadataV1Disabled: true,
      timeout: 1000,
      maxRetries: 1,
    });
    expect(loadRole).not.toHaveBeenCalled();
  });

  it('역할의 임시 세션 토큰으로 실제 SDK의 GET URL을 로컬에서 서명한다', async () => {
    const { bucket, client } = createS3StorageOptions(
      config({ ...basic, NODE_ENV: 'production' }),
    );
    const s3 = new S3Client(client);
    try {
      const url = await getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket: bucket, Key: 'post-audio/test.m4a' }),
        { expiresIn: 60 },
      );
      const params = new URL(url).searchParams;
      expect(loadRole).toHaveBeenCalled();
      expect(params.get('X-Amz-Security-Token')).toBe(roleKeys.sessionToken);
      expect(params.get('X-Amz-Expires')).toBe('60');
    } finally {
      s3.destroy();
    }
  });

  it.each([
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
    'AWS_PROFILE',
    'AWS_CONFIG_FILE',
    'AWS_SHARED_CREDENTIALS_FILE',
    'AWS_EC2_METADATA_SERVICE_ENDPOINT',
    'AWS_S3_BUCKET',
    'AWS_REGION',
  ])('운영 환경에서 잘못 설정한 %s를 거절한다', (key) => {
    const value = key === 'AWS_S3_BUCKET' || key === 'AWS_REGION' ? '' : 'test';
    expect(() =>
      createS3StorageOptions(
        config({ ...basic, NODE_ENV: 'production', [key]: value }),
      ),
    ).toThrow(key);
    expect(fromImds).not.toHaveBeenCalled();
  });

  it('메타데이터 접근이 비활성화되면 운영 인증을 다른 방식으로 대체하지 않는다', () => {
    expect(() =>
      createS3StorageOptions(
        config({
          ...basic,
          NODE_ENV: 'production',
          AWS_EC2_METADATA_DISABLED: 'true',
        }),
      ),
    ).toThrow('IMDS');
    expect(fromImds).not.toHaveBeenCalled();
  });

  it('운영 이미지의 복원 실행은 EC2 역할·일반 키를 쓰지 않는다', () => {
    const options = createS3StorageOptions(
      config({
        ...basic,
        ...restoreKeys,
        NODE_ENV: 'production',
        RESTORE_MODE: 'true',
        AWS_ACCESS_KEY_ID: 'must-not-be-used',
        AWS_SECRET_ACCESS_KEY: 'must-not-be-used',
      }),
    );
    expect(options.client.credentials).toEqual({
      accessKeyId: restoreKeys.RESTORE_S3_ACCESS_KEY_ID,
      secretAccessKey: restoreKeys.RESTORE_S3_SECRET_ACCESS_KEY,
      sessionToken: restoreKeys.RESTORE_S3_SESSION_TOKEN,
    });
    expect(fromImds).not.toHaveBeenCalled();
  });

  it.each(['RESTORE_S3_ACCESS_KEY_ID', 'RESTORE_S3_SECRET_ACCESS_KEY'])(
    '복원 자격증명 %s가 누락되면 안전하게 중단한다',
    (key) => {
      expect(() =>
        createS3StorageOptions(
          config({
            ...basic,
            ...restoreKeys,
            NODE_ENV: 'production',
            RESTORE_MODE: 'true',
            AWS_ACCESS_KEY_ID: 'regular-key',
            AWS_SECRET_ACCESS_KEY: 'regular-secret',
            [key]: '',
          }),
        ),
      ).toThrow(key);
      expect(fromImds).not.toHaveBeenCalled();
    },
  );

  it('개발은 기존 명시적 키를 사용하고 키가 없어도 IAM 역할로 대체하지 않는다', () => {
    expect(
      createS3StorageOptions(config({ ...basic, NODE_ENV: 'development' }))
        .client.credentials,
    ).toEqual({ accessKeyId: '', secretAccessKey: '' });
    expect(
      createS3StorageOptions(
        config({
          ...basic,
          NODE_ENV: 'development',
          AWS_ACCESS_KEY_ID: 'dev-key',
          AWS_SECRET_ACCESS_KEY: 'dev-secret',
          AWS_SESSION_TOKEN: 'dev-token',
        }),
      ).client.credentials,
    ).toEqual({
      accessKeyId: 'dev-key',
      secretAccessKey: 'dev-secret',
      sessionToken: 'dev-token',
    });
    expect(fromImds).not.toHaveBeenCalled();
  });
});
