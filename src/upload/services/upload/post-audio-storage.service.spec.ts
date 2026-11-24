import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from '../../../users/entities/user.entity';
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

  const key = 'post-audio/test-attachment.m4a';
  const buffer = Buffer.from('fake audio bytes');

  beforeEach(async () => {
    mockSend.mockReset();
    mockSend.mockResolvedValue({});

    const config: Record<string, string | number> = {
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
