import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { JwtStrategy } from '../../../auth/strategies/jwt.strategy';
import { POST_AUDIO_LIMITS } from '../../constants/post-audio.constants';
import type { PostAudioUploadResponseDto } from '../../dto/post-audio-upload-response.dto';
import { PostAudioUploadService } from '../../services/post-audio-upload.service';
import { UploadService } from '../../services/upload/upload.service';
import { UploadController } from './upload.controller';

// 실제 환경변수나 운영 키를 사용하지 않는다.
const TEST_SECRET = 'post-audio-http-test-secret-only';

describe('음성 업로드 HTTP', () => {
  let app: INestApplication<App>;
  let token: string;
  let invalidToken: string;
  let expiredToken: string;
  let refreshToken: string;

  const ownerId = 1;
  const buffer = Buffer.from('fake audio bytes');
  const endpoint = '/upload/post-audio';

  const response: PostAudioUploadResponseDto = {
    audioAttachmentId: '77f552b2-12cb-49ea-8c48-a79ca73bb659',
    durationMs: 5000,
    sizeBytes: buffer.length,
    expiresAt: '2026-11-25T04:30:00.000Z',
  };

  const audioService: jest.Mocked<Pick<PostAudioUploadService, 'upload'>> = {
    upload: jest.fn(),
  };

  const profileService: jest.Mocked<Pick<UploadService, 'uploadProfileImage'>> =
    {
      uploadProfileImage: jest.fn(),
    };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret: TEST_SECRET,
          signOptions: { expiresIn: '5m' },
        }),
      ],
      controllers: [UploadController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: (name: string) => {
              if (name === 'JWT_SECRET') return TEST_SECRET;
              throw new Error(`예상하지 못한 설정: ${name}`);
            },
          },
        },
        {
          provide: PostAudioUploadService,
          useValue: audioService,
        },
        {
          provide: UploadService,
          useValue: profileService,
        },
      ],
    }).compile();

    const jwt = module.get(JwtService);

    token = jwt.sign({ sub: ownerId, type: 'access' });

    invalidToken = jwt.sign(
      { sub: ownerId, type: 'access' },
      { secret: 'different-test-secret' },
    );

    expiredToken = jwt.sign(
      { sub: ownerId, type: 'access' },
      { expiresIn: -1 },
    );

    refreshToken = jwt.sign({ sub: ownerId, type: 'refresh' });

    app = module.createNestApplication<INestApplication<App>>();
    app.useLogger(false);

    // 사용 가능한 임의 포트를 사용하므로 개발 서버와 충돌하지 않는다.
    await app.listen(0, '127.0.0.1');
  });

  beforeEach(() => {
    audioService.upload.mockReset();
    profileService.uploadProfileImage.mockReset();
    audioService.upload.mockResolvedValue(response);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('유효한 토큰과 audio 파일을 받으면 201을 반환한다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .attach('audio', buffer, {
        filename: 'test.m4a',
        contentType: 'audio/mp4',
      })
      .expect(201)
      .expect(response);

    expect(audioService.upload).toHaveBeenCalledWith(ownerId, buffer);
  });

  it('토큰이 없으면 401이며 업로드 Service를 호출하지 않는다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .attach('audio', buffer, 'test.m4a')
      .expect(401);

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it.each(['invalid', 'expired', 'refresh'])(
    '%s 토큰을 거절한다',
    async (kind) => {
      const tokens = {
        invalid: invalidToken,
        expired: expiredToken,
        refresh: refreshToken,
      };
      const selected =
        kind === 'invalid'
          ? tokens.invalid
          : kind === 'expired'
            ? tokens.expired
            : tokens.refresh;

      await request(app.getHttpServer())
        .post(endpoint)
        .set('Authorization', `Bearer ${selected}`)
        .attach('audio', buffer, 'test.m4a')
        .expect(401);

      expect(audioService.upload).not.toHaveBeenCalled();
    },
  );

  it('파일이 없으면 400을 반환한다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(400);

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it('audio가 아닌 파일 필드는 거절한다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .attach('image', buffer, 'test.m4a')
      .expect(400);

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it('2MiB를 초과하는 파일은 413으로 거절한다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .attach(
        'audio',
        Buffer.alloc(POST_AUDIO_LIMITS.maxSizeBytes + 1),
        'too-large.m4a',
      )
      .expect(413);

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it('파일 두 개를 거절한다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .attach('audio', buffer, 'first.m4a')
      .attach('audio', buffer, 'second.m4a')
      .expect(400);

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it('본문에 사용자 ID를 넣는 요청은 거절한다', async () => {
    await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .field('ownerId', '999')
      .attach('audio', buffer, 'test.m4a')
      .expect(400);

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it.each([-1, 0])(
    '2MiB 상한 대비 %i바이트 파일은 업로드 Service에 전달한다',
    async (offset) => {
      // 파일 내용 검증은 가짜 Service로 대체하고 수신 크기 경계만 확인한다.
      const exactSize = Buffer.alloc(POST_AUDIO_LIMITS.maxSizeBytes + offset);
      const expectedResponse = {
        ...response,
        sizeBytes: exactSize.length,
      };

      audioService.upload.mockResolvedValueOnce(expectedResponse);

      await request(app.getHttpServer())
        .post(endpoint)
        .set('Authorization', `Bearer ${token}`)
        .attach('audio', exactSize, {
          filename: 'exact-size.m4a',
          contentType: 'audio/mp4',
        })
        .expect(201)
        .expect(expectedResponse);

      expect(audioService.upload).toHaveBeenCalledWith(ownerId, exactSize);
    },
  );
});
