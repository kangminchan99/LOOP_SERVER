import type { S3ClientConfig } from '@aws-sdk/client-s3';
import { fromInstanceMetadata } from '@aws-sdk/credential-providers';
import type { ConfigService } from '@nestjs/config';
import { getRestoreMode } from '../config/restore.config';

type S3StorageOptions = {
  bucket: string;
  client: S3ClientConfig;
};

// 고정된 AWS 어댑터는 옵션을 IMDS 공급자에 전달한다. 배포 시 EC2에서도 HttpTokens를 required로 설정한다.
const IMDS_OPTIONS = {
  ec2MetadataV1Disabled: true,
  timeout: 1000,
  maxRetries: 1,
};

function configuredValue(
  config: ConfigService,
  name: string,
): string | undefined {
  const value = config.get<unknown>(name);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function requireValue(config: ConfigService, name: string): string {
  const value = configuredValue(config, name);
  if (value === undefined) {
    throw new Error(`S3 설정에는 ${name}이(가) 필요합니다.`);
  }
  return value;
}

export function createS3StorageOptions(
  config: ConfigService,
): S3StorageOptions {
  const restore = getRestoreMode(config);
  const production = config.get<string>('NODE_ENV') === 'production';
  const strict = restore || production;
  const bucket = strict
    ? requireValue(config, 'AWS_S3_BUCKET')
    : (configuredValue(config, 'AWS_S3_BUCKET') ?? '');
  const region = strict
    ? requireValue(config, 'AWS_REGION')
    : (configuredValue(config, 'AWS_REGION') ?? '');

  // 복원은 별도 GET 전용 자격증명만 사용한다. EC2 역할로 대체하지 않는다.
  if (restore) {
    const sessionToken = configuredValue(config, 'RESTORE_S3_SESSION_TOKEN');
    return {
      bucket,
      client: {
        region,
        credentials: {
          accessKeyId: requireValue(config, 'RESTORE_S3_ACCESS_KEY_ID'),
          secretAccessKey: requireValue(config, 'RESTORE_S3_SECRET_ACCESS_KEY'),
          ...(sessionToken ? { sessionToken } : {}),
        },
      },
    };
  }

  if (production) {
    for (const name of [
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_SESSION_TOKEN',
      'AWS_PROFILE',
      'AWS_CONFIG_FILE',
      'AWS_SHARED_CREDENTIALS_FILE',
      'AWS_EC2_METADATA_SERVICE_ENDPOINT',
    ]) {
      if (configuredValue(config, name)) {
        throw new Error(
          `EC2 역할로 S3에 연결할 때는 ${name}을(를) 제거하세요.`,
        );
      }
    }
    const disabled = configuredValue(config, 'AWS_EC2_METADATA_DISABLED');
    if (disabled !== undefined && disabled !== 'false') {
      throw new Error('운영 S3의 EC2 역할 인증에는 IMDS가 필요합니다.');
    }
    return {
      bucket,
      client: {
        region,
        // 기본 인증 체인의 정적 키·프로필 대신 EC2 임시 자격증명만 사용한다.
        credentials: fromInstanceMetadata(IMDS_OPTIONS),
      },
    };
  }

  const sessionToken = configuredValue(config, 'AWS_SESSION_TOKEN');
  return {
    bucket,
    client: {
      region,
      // 개발 환경의 기존 키 사용을 유지하되, 빈 경우에도 IAM 역할로 대체하지 않는다.
      credentials: {
        accessKeyId: configuredValue(config, 'AWS_ACCESS_KEY_ID') ?? '',
        secretAccessKey: configuredValue(config, 'AWS_SECRET_ACCESS_KEY') ?? '',
        ...(sessionToken ? { sessionToken } : {}),
      },
    },
  };
}
