import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import sharp from 'sharp';
import { User } from '../../../users/entities/user.entity';
import { UploadService } from './upload.service';
import { POST_AUDIO_LIMITS } from '../../constants/post-audio.constants';

jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));
jest.mock('sharp', () => ({ __esModule: true, default: jest.fn() }));

describe('UploadService', () => {
  let service: UploadService;
  let config: Record<string, unknown>;
  const sign = jest.mocked(getSignedUrl);
  const optimizeImage = jest.mocked(sharp);
  const send = jest.spyOn(
    S3Client.prototype,
    'send',
  ) as unknown as jest.SpyInstance<Promise<unknown>, [unknown]>;
  const usersRepository = {
    findOne: jest.fn<Promise<User | null>, [{ where: { id: number } }]>(),
    save: jest.fn<Promise<User>, [User]>(),
  };
  const imageProcessing = {
    rotate: jest.fn(),
    resize: jest.fn(),
    webp: jest.fn(),
    toBuffer: jest.fn<Promise<Buffer>, []>(),
  };
  const inputBuffer = Buffer.from('image bytes');
  const optimizedBuffer = Buffer.from('optimized WebP bytes');
  const file = {
    originalname: 'avatar.png',
    buffer: inputBuffer,
    mimetype: 'image/png',
  };

  beforeEach(async () => {
    sign.mockReset();
    sign.mockResolvedValue('https://example.com/signed');
    send.mockReset();
    send.mockResolvedValue({});
    optimizeImage.mockReset();
    imageProcessing.rotate.mockReset().mockReturnValue(imageProcessing);
    imageProcessing.resize.mockReset().mockReturnValue(imageProcessing);
    imageProcessing.webp.mockReset().mockReturnValue(imageProcessing);
    imageProcessing.toBuffer.mockReset().mockResolvedValue(optimizedBuffer);
    optimizeImage.mockReturnValue(imageProcessing as unknown as sharp.Sharp);
    const user = Object.assign(new User(), { id: 42, profileImageUrl: null });
    usersRepository.findOne.mockReset().mockResolvedValue(user);
    usersRepository.save.mockReset().mockResolvedValue(user);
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
        { provide: getRepositoryToken(User), useValue: usersRepository },
        {
          provide: ConfigService,
          useValue: { get: (key: string) => config[key] },
        },
      ],
    }).compile();
    service = module.get(UploadService);
  });

  afterAll(() => {
    send.mockRestore();
  });

  const expectNoUploadWork = () => {
    expect(optimizeImage).not.toHaveBeenCalled();
    expect(imageProcessing.rotate).not.toHaveBeenCalled();
    expect(imageProcessing.resize).not.toHaveBeenCalled();
    expect(imageProcessing.webp).not.toHaveBeenCalled();
    expect(imageProcessing.toBuffer).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(usersRepository.findOne).not.toHaveBeenCalled();
    expect(usersRepository.save).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  };

  it('복원 모드에서는 외부 작업 값이 잘못 켜져도 S3 쓰기를 차단한다', async () => {
    config.RESTORE_MODE = 'true';
    config.EXTERNAL_EFFECTS_ENABLED = 'true';

    await expect(service.uploadProfileImage(42, file)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(
      service.uploadPostAudioFile('post-audio/test.m4a', inputBuffer),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      service.deletePostAudioFile('post-audio/test.m4a'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expectNoUploadWork();
  });

  describe('외부 작업이 비활성화된 경우에도 프로필 조회는 허용한다', () => {
    beforeEach(() => {
      config.EXTERNAL_EFFECTS_ENABLED = 'false';
    });

    it('사진이 없으면 서명하지 않는다', async () => {
      await expect(service.toSignedProfileImageUrl(null)).resolves.toBeNull();
      expect(sign).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it('기존 외부 URL은 그대로 반환한다', async () => {
      await expect(
        service.toSignedProfileImageUrl('https://example.com/photo.jpg'),
      ).resolves.toBe('https://example.com/photo.jpg');
      expect(sign).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it('S3 키는 만료 시간이 있는 서명 URL로 변환한다', async () => {
      sign.mockResolvedValue('https://example.com/signed');
      await expect(
        service.toSignedProfileImageUrl('profiles/test.webp'),
      ).resolves.toBe('https://example.com/signed');
      expect(sign).toHaveBeenCalledWith(
        expect.any(S3Client),
        expect.any(GetObjectCommand),
        { expiresIn: 300 },
      );
      expect(sign.mock.calls[0][1].input).toEqual({
        Bucket: 'test-bucket',
        Key: 'profiles/test.webp',
      });
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('음성 재생 URL 서명', () => {
    const key = 'post-audio/00000000-0000-4000-8000-000000000001.m4a';

    it('음성 전용 60초·콘텐츠 형식·캐시 정책을 서명에 포함한다', async () => {
      const now = jest
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse('2026-11-29T03:00:00.123Z'));
      try {
        const result = await service.createPostAudioPlaybackUrl(key);
        expect(result).toEqual({
          url: 'https://example.com/signed',
          expiresAt: '2026-11-29T03:01:00.000Z',
        });
        expect(sign).toHaveBeenCalledWith(
          expect.any(S3Client),
          expect.any(GetObjectCommand),
          {
            expiresIn: POST_AUDIO_LIMITS.playbackUrlTtlSeconds,
            signingDate: new Date('2026-11-29T03:00:00.000Z'),
          },
        );
        expect(sign.mock.calls[0][1].input).toEqual({
          Bucket: 'test-bucket',
          Key: key,
          ResponseContentType: 'audio/mp4',
          ResponseCacheControl: 'private, no-store',
        });
        expect(send).not.toHaveBeenCalled();
      } finally {
        now.mockRestore();
      }
    });

    it('실제 SDK도 AWS 전송 없이 60초짜리 URL을 생성한다', async () => {
      const actual = jest.requireActual<
        typeof import('@aws-sdk/s3-request-presigner')
      >('@aws-sdk/s3-request-presigner');
      sign.mockImplementationOnce(actual.getSignedUrl);
      const result = await service.createPostAudioPlaybackUrl(key);
      const url = new URL(result.url);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
      expect(url.searchParams.get('X-Amz-Date')).toMatch(/^\d{8}T\d{6}Z$/);
      expect(url.searchParams.get('response-content-type')).toBe('audio/mp4');
      expect(url.searchParams.get('response-cache-control')).toBe(
        'private, no-store',
      );
      expect(url.pathname).toBe('/' + key);
      expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
      expect(send).not.toHaveBeenCalled();
    });

    it.each([
      '',
      'profiles/test.webp',
      'post-audio/test.m4a',
      '../post-audio/test.m4a',
      key + '?extra=1',
      key + '/other',
      key.replace('4000', '1000'),
    ])('경로 %j는 서명 전에 거절한다', async (value) => {
      await expect(
        service.createPostAudioPlaybackUrl(value),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(sign).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it('외부 변경 작업이 꺼져도 읽기용 서명은 유지한다', async () => {
      config.EXTERNAL_EFFECTS_ENABLED = 'false';
      config.RESTORE_MODE = 'true';
      await expect(
        service.createPostAudioPlaybackUrl(key),
      ).resolves.toHaveProperty('url');
      expect(sign).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
    });

    it('서명 실패의 내부 정보 대신 일반적인 503만 반환한다', async () => {
      sign.mockRejectedValueOnce(
        new Error('test-secret internal bucket details'),
      );
      await expect(
        service.createPostAudioPlaybackUrl(key),
      ).rejects.toMatchObject({
        status: 503,
        message: '음성 재생 주소를 생성하지 못했습니다.',
      });
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('프로필 이미지 업로드', () => {
    it('false이면 파일 바이트 접근·이미지 처리·S3·DB·서명 전에 정확한 503으로 차단한다', async () => {
      config.EXTERNAL_EFFECTS_ENABLED = 'false';
      const readBuffer = jest.fn<Buffer, []>(() => {
        throw new Error('이미지 바이트에 접근하면 안 됩니다.');
      });
      const unreadableFile = {
        originalname: 'avatar.png',
        mimetype: 'image/png',
        get buffer(): Buffer {
          return readBuffer();
        },
      };

      const upload = service.uploadProfileImage(42, unreadableFile);

      await expect(upload).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(upload).rejects.toMatchObject({
        status: 503,
        message: '외부 작업이 비활성화되어 S3 파일 변경을 차단했습니다.',
      });
      expect(readBuffer).not.toHaveBeenCalled();
      expectNoUploadWork();
    });

    it.each([undefined, null, '', 'TRUE', ' true ', '1', true, false, 1, 0])(
      '설정값 %p은 누락·오류로 처리하고 업로드 부수효과를 실행하지 않는다',
      async (value) => {
        if (value === undefined) {
          delete config.EXTERNAL_EFFECTS_ENABLED;
        } else {
          config.EXTERNAL_EFFECTS_ENABLED = value;
        }

        await expect(service.uploadProfileImage(42, file)).rejects.toThrow(
          'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.',
        );
        expectNoUploadWork();
      },
    );

    it('true이면 기존 1080·WebP 55 최적화 후 S3 저장·프로필 키 저장·GET 서명을 수행한다', async () => {
      const result = await service.uploadProfileImage(42, file);

      expect(result.key).toMatch(
        /^profiles\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.webp$/,
      );
      expect(result.signedUrl).toBe('https://example.com/signed');
      expect(optimizeImage).toHaveBeenCalledWith(inputBuffer);
      expect(imageProcessing.rotate).toHaveBeenCalledWith();
      expect(imageProcessing.resize).toHaveBeenCalledWith({
        width: 1080,
        height: 1080,
        fit: 'inside',
        withoutEnlargement: true,
      });
      expect(imageProcessing.webp).toHaveBeenCalledWith({
        quality: 55,
        effort: 4,
      });
      expect(imageProcessing.toBuffer).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(expect.any(PutObjectCommand));
      const command: unknown = send.mock.calls[0][0];
      expect(command).toBeInstanceOf(PutObjectCommand);
      if (!(command instanceof PutObjectCommand)) {
        throw new Error('S3 PutObjectCommand가 필요합니다.');
      }
      expect(command.input).toEqual({
        Bucket: 'test-bucket',
        Key: result.key,
        Body: optimizedBuffer,
        ContentType: 'image/webp',
      });
      expect(usersRepository.findOne).toHaveBeenCalledWith({
        where: { id: 42 },
      });
      expect(usersRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 42, profileImageUrl: result.key }),
      );
      expect(sign).toHaveBeenCalledWith(
        expect.any(S3Client),
        expect.any(GetObjectCommand),
        { expiresIn: 300 },
      );
      expect(sign.mock.calls[0][1].input).toEqual({
        Bucket: 'test-bucket',
        Key: result.key,
      });
      expect(send.mock.invocationCallOrder[0]).toBeLessThan(
        usersRepository.findOne.mock.invocationCallOrder[0],
      );
      expect(usersRepository.save.mock.invocationCallOrder[0]).toBeLessThan(
        sign.mock.invocationCallOrder[0],
      );
    });

    it('업로드 후 사용자가 없으면 기존 404를 유지하고 저장·서명하지 않는다', async () => {
      usersRepository.findOne.mockResolvedValue(null);
      const upload = service.uploadProfileImage(42, file);

      await expect(upload).rejects.toBeInstanceOf(NotFoundException);
      await expect(upload).rejects.toMatchObject({
        status: 404,
        message: '유저를 찾을 수 없습니다.',
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(usersRepository.save).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
    });

    it.each(['image', 's3', 'lookup', 'save', 'sign'] as const)(
      '%s 실패는 내부 정보를 노출하지 않는 기존 500으로 변환한다',
      async (failureStage) => {
        const failure = new Error('private-account/test-bucket/internal-key');
        switch (failureStage) {
          case 'image':
            imageProcessing.toBuffer.mockRejectedValue(failure);
            break;
          case 's3':
            send.mockRejectedValue(failure);
            break;
          case 'lookup':
            usersRepository.findOne.mockRejectedValue(failure);
            break;
          case 'save':
            usersRepository.save.mockRejectedValue(failure);
            break;
          case 'sign':
            sign.mockRejectedValue(failure);
            break;
        }

        const upload = service.uploadProfileImage(42, file);

        await expect(upload).rejects.toBeInstanceOf(
          InternalServerErrorException,
        );
        await expect(upload).rejects.toMatchObject({
          status: 500,
          message: '이미지 업로드에 실패했습니다.',
        });
        if (failureStage === 'image') {
          expect(send).not.toHaveBeenCalled();
        }
        if (failureStage === 'image' || failureStage === 's3') {
          expect(usersRepository.findOne).not.toHaveBeenCalled();
        }
        if (failureStage !== 'sign') {
          expect(sign).not.toHaveBeenCalled();
        }
      },
    );
  });
});
