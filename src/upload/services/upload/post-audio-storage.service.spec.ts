import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from '../../../users/entities/user.entity';
import { POST_AUDIO_LIMITS } from '../../constants/post-audio.constants';
import { UploadService } from './upload.service';

const mockSend = jest.fn<
  Promise<unknown>,
  [
    command: PutObjectCommand | DeleteObjectCommand,
    options?: { abortSignal?: AbortSignal },
  ]
>();

// 명령 객체는 실제 SDK 것을 사용하고, 전송만 가짜로 교체한다.
jest.mock('@aws-sdk/client-s3', () => {
  const actual =
    jest.requireActual<typeof import('@aws-sdk/client-s3')>(
      '@aws-sdk/client-s3',
    );

  return {
    ...actual,
    S3Client: class {
      send = mockSend;
    },
  };
});

describe('UploadService 음성 저장·삭제', () => {
  let service: UploadService;
  let config: Record<string, unknown>;

  const key = 'post-audio/test-attachment.m4a';
  const buffer = Buffer.from('fake audio bytes');
  const disabledMessage =
    '외부 작업이 비활성화되어 S3 파일 변경을 차단했습니다.';
  const invalidConfigurationMessage =
    'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.';
  const operations = ['upload', 'delete'] as const;

  const requestAudioOperation = (
    operation: (typeof operations)[number],
    objectKey = key,
  ) =>
    operation === 'upload'
      ? service.uploadPostAudioFile(objectKey, buffer)
      : service.deletePostAudioFile(objectKey);

  beforeEach(async () => {
    mockSend.mockReset();
    mockSend.mockResolvedValue({});

    config = {
      EXTERNAL_EFFECTS_ENABLED: 'true',
      AWS_REGION: 'ap-northeast-2',
      AWS_S3_BUCKET: 'test-bucket',
      AWS_ACCESS_KEY_ID: 'test-key',
      AWS_SECRET_ACCESS_KEY: 'test-secret',
      AWS_S3_SIGNED_URL_EXPIRES_IN: 300,
    };

    const module = await Test.createTestingModule({
      providers: [
        UploadService,
        {
          provide: getRepositoryToken(User),
          useValue: {},
        },
        {
          provide: ConfigService,
          useValue: {
            get: (name: string) => config[name],
          },
        },
      ],
    }).compile();

    service = module.get(UploadService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('올바른 경로·파일 내용·설정으로 저장 명령을 전송한다', async () => {
    await service.uploadPostAudioFile(key, buffer);

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          Bucket: 'test-bucket',
          Key: key,
          Body: buffer,
          ContentLength: buffer.length,
          ContentType: 'audio/mp4',
          CacheControl: 'private, no-store',
          IfNoneMatch: '*',
        },
      }),
      expect.anything(),
    );
  });

  it('지정한 음성 경로로 삭제 명령을 전송한다', async () => {
    await service.deletePostAudioFile(key);

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          Bucket: 'test-bucket',
          Key: key,
        },
      }),
      expect.anything(),
    );
  });

  describe.each(operations)('%s 외부 작업 차단', (operation) => {
    it.each([key, 'profiles/test.webp'])(
      'false이면 경로 %j 검증과 AWS 전송 전에 정확한 503으로 차단한다',
      async (objectKey) => {
        config.EXTERNAL_EFFECTS_ENABLED = 'false';

        const request = requestAudioOperation(operation, objectKey);

        await expect(request).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
        await expect(request).rejects.toMatchObject({
          status: 503,
          message: disabledMessage,
          response: {
            statusCode: 503,
            message: disabledMessage,
            error: 'Service Unavailable',
          },
        });
        expect(mockSend).not.toHaveBeenCalled();
      },
    );

    it.each([undefined, '', 'TRUE', 'invalid', true, false])(
      '누락되거나 잘못된 설정 %j의 검증 오류를 경로 검증과 AWS 전송 전에 그대로 전달한다',
      async (value) => {
        config.EXTERNAL_EFFECTS_ENABLED = value;

        await expect(
          requestAudioOperation(operation, 'profiles/test.webp'),
        ).rejects.toEqual(new Error(invalidConfigurationMessage));

        expect(mockSend).not.toHaveBeenCalled();
      },
    );

    it('매 호출마다 설정을 다시 확인하고 재활성화하면 정상 전송한다', async () => {
      await requestAudioOperation(operation);
      expect(mockSend).toHaveBeenCalledTimes(1);

      config.EXTERNAL_EFFECTS_ENABLED = 'false';
      await expect(requestAudioOperation(operation)).rejects.toThrow(
        disabledMessage,
      );
      expect(mockSend).toHaveBeenCalledTimes(1);

      config.EXTERNAL_EFFECTS_ENABLED = 'true';
      await requestAudioOperation(operation);
      expect(mockSend).toHaveBeenCalledTimes(2);
    });

    it('true이면 기존 저장소 제한 시간으로 AWS 요청을 전송한다', async () => {
      const signal = new AbortController().signal;
      const timeout = jest
        .spyOn(AbortSignal, 'timeout')
        .mockReturnValue(signal);

      await requestAudioOperation(operation);

      expect(timeout).toHaveBeenCalledTimes(1);
      expect(timeout).toHaveBeenCalledWith(POST_AUDIO_LIMITS.storageTimeoutMs);
      expect(mockSend).toHaveBeenCalledWith(expect.anything(), {
        abortSignal: signal,
      });
    });
  });

  it.each(['profiles/test.webp', '', 'post-audiox/test.m4a'])(
    '잘못된 경로 %j는 AWS 요청 전에 거절한다',
    async (invalidKey) => {
      await expect(
        service.uploadPostAudioFile(invalidKey, buffer),
      ).rejects.toBeInstanceOf(InternalServerErrorException);

      await expect(
        service.deletePostAudioFile(invalidKey),
      ).rejects.toBeInstanceOf(InternalServerErrorException);

      expect(mockSend).not.toHaveBeenCalled();
    },
  );

  it.each(['upload', 'delete'])(
    '%s 요청의 AWS 오류를 503으로 변환한다',
    async (operation) => {
      mockSend.mockRejectedValueOnce(new Error('AWS internal error'));

      const request =
        operation === 'upload'
          ? service.uploadPostAudioFile(key, buffer)
          : service.deletePostAudioFile(key);

      await expect(request).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );
});
