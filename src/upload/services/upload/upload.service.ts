// NestJS 의존성 주입 데코레이터 + HTTP 예외 클래스
// Injectable: 이 클래스를 NestJS DI 컨테이너에 등록해 다른 곳에서 주입 가능하게 함
// InternalServerErrorException: S3 업로드 실패 시 500 응답으로 변환하는 데 사용
import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

// NestJS 환경변수 접근 서비스
// .env 파일의 값을 타입 안전하게 읽을 수 있게 해줌 (process.env 직접 접근 대신 사용)
import { ConfigService } from '@nestjs/config';

// AWS SDK v3 S3 관련 클래스
// S3Client: S3와 통신하는 클라이언트 인스턴스
// PutObjectCommand: S3에 파일을 업로드하는 명령 객체 (SDK v3는 커맨드 패턴 사용)
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { Repository } from 'typeorm';
import { getExternalEffectsEnabled } from '../../../config/external-effects.config';
import { User } from '../../../users/entities/user.entity';

// Node.js 내장 path 모듈
// extname: 파일 경로에서 확장자만 추출 (예: 'photo.jpg' → '.jpg')
// import { extname } from 'path';

import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { POST_AUDIO_LIMITS } from '../../constants/post-audio.constants';

interface UploadedImageFile {
  originalname: string;
  buffer: Buffer;
  mimetype: string;
}

interface UploadedImageResult {
  key: string;
  signedUrl: string;
}

@Injectable()
export class UploadService {
  private readonly s3Client: S3Client;
  private readonly bucket: string;
  private readonly region: string;
  private readonly signedUrlExpiresIn: number;

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {
    this.region = this.configService.get<string>('AWS_REGION', '');
    this.bucket = this.configService.get<string>('AWS_S3_BUCKET', '');
    this.signedUrlExpiresIn = this.configService.get<number>(
      'AWS_S3_SIGNED_URL_EXPIRES_IN',
      300,
    );

    // S3Client는 매 요청마다 새로 만들면 커넥션 비용이 발생하므로
    // 생성자에서 한 번만 만들고 인스턴스 전체에서 재사용한다.
    // credentials는 .env에서 읽어오기 때문에
    // 개발/운영 환경 코드 변경 없이 버킷만 달라진다.
    this.s3Client = new S3Client({
      region: this.region,
      credentials: {
        accessKeyId: this.configService.get<string>('AWS_ACCESS_KEY_ID', ''),
        secretAccessKey: this.configService.get<string>(
          'AWS_SECRET_ACCESS_KEY',
          '',
        ),
      },
    });
  }

  async uploadProfileImage(
    userId: number,
    file: UploadedImageFile,
  ): Promise<UploadedImageResult> {
    // 이미지 변환·S3 업로드·프로필 DB 수정 전에 허용 여부를 확인한다.
    this.assertStorageWritesEnabled();

    const key = this.buildObjectKey();

    try {
      // 테스트 용량 절감: 긴 변 최대 1080, WebP 품질 55
      const optimizedBuffer: Buffer = await sharp(file.buffer)
        .rotate()
        .resize({
          width: 1080,
          height: 1080,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 55, effort: 4 })
        .toBuffer();

      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: optimizedBuffer,
          // ContentType을 명시하지 않으면 S3가 'application/octet-stream'으로
          // 저장해서 브라우저가 이미지로 렌더링하지 못하고 다운로드로 처리한다.
          ContentType: 'image/webp',
        }),
      );

      await this.updateUserProfileImageKey(userId, key);

      // 업로드 직후 앱에서 즉시 미리보기를 할 수 있도록 Presigned URL을 발급한다.
      const signedUrl = await this.getSignedGetUrl(key);
      return { key, signedUrl };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      // AWS SDK 에러에는 계정 정보나 버킷 내부 구조가 포함될 수 있어
      // 그대로 노출하면 보안 위협이 되므로 일반 메시지로 변환한다.
      throw new InternalServerErrorException('이미지 업로드에 실패했습니다.');
    }
  }

  // 검증을 마친 음성 바이트를 서버가 지정한 S3 경로에 저장한다.
  async uploadPostAudioFile(objectKey: string, buffer: Buffer): Promise<void> {
    // try 밖에서 차단해 503 오류와 원래 차단 사유를 유지한다.
    this.assertStorageWritesEnabled();

    // 프로필 이미지 경로 등으로 잘못 저장하는 것을 방어한다.
    if (!objectKey.startsWith('post-audio/')) {
      throw new InternalServerErrorException(
        '음성 파일 저장 경로가 올바르지 않습니다.',
      );
    }

    try {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          Body: buffer,
          ContentLength: buffer.length,
          ContentType: 'audio/mp4',
          CacheControl: 'private, no-store',

          // 같은 키의 기존 객체를 덮어쓰지 않는다.
          IfNoneMatch: '*',
        }),
        {
          abortSignal: AbortSignal.timeout(POST_AUDIO_LIMITS.storageTimeoutMs),
        },
      );
    } catch {
      // AWS 내부 오류나 버킷 정보를 외부에 노출하지 않는다.
      throw new ServiceUnavailableException('음성 파일 저장에 실패했습니다.');
    }
  }

  // 정리 대상으로 확인된 음성 객체에 대해서만 호출한다.
  async deletePostAudioFile(objectKey: string): Promise<void> {
    // 실제 삭제 요청 전에 파일 변경 허용 여부를 확인한다.
    this.assertStorageWritesEnabled();

    if (!objectKey.startsWith('post-audio/')) {
      throw new InternalServerErrorException(
        '음성 파일 삭제 경로가 올바르지 않습니다.',
      );
    }

    try {
      await this.s3Client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
        {
          abortSignal: AbortSignal.timeout(POST_AUDIO_LIMITS.storageTimeoutMs),
        },
      );
    } catch {
      throw new ServiceUnavailableException('음성 파일 정리에 실패했습니다.');
    }
  }

  // 파일 변경만 차단하며 조회용 GET 서명은 유지한다.
  private assertStorageWritesEnabled(): void {
    if (!getExternalEffectsEnabled(this.configService)) {
      throw new ServiceUnavailableException(
        '외부 작업이 비활성화되어 S3 파일 변경을 차단했습니다.',
      );
    }
  }

  // 같은 원본 파일명으로 여러 번 업로드하면 S3에서 덮어쓰기가 발생한다.
  // uuid로 파일명을 교체하고 연/월 폴더로 분류하면
  // 충돌을 방지하고 S3 수명주기 정책을 날짜 기준으로 적용할 수 있다.
  private buildObjectKey(): string {
    const now = new Date();
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    return `profiles/${yyyy}/${mm}/${randomUUID()}.webp`;
  }

  async toSignedProfileImageUrl(
    profileImageValue: string | null,
  ): Promise<string | null> {
    if (!profileImageValue) {
      return null;
    }

    // 이전 데이터가 URL 형태로 저장된 경우도 안전하게 그대로 반환한다.
    if (/^https?:\/\//.test(profileImageValue)) {
      return profileImageValue;
    }

    // DB에 key만 저장된 경우 조회 시점마다 새 Presigned URL로 변환한다.
    return this.getSignedGetUrl(profileImageValue);
  }

  private async updateUserProfileImageKey(
    userId: number,
    profileImageKey: string,
  ): Promise<void> {
    const user = await this.usersRepository.findOne({ where: { id: userId } });

    if (!user) {
      throw new NotFoundException('유저를 찾을 수 없습니다.');
    }

    user.profileImageUrl = profileImageKey;
    await this.usersRepository.save(user);
  }

  private async getSignedGetUrl(key: string): Promise<string> {
    // expiresIn 이후 만료되므로 클라이언트는 필요 시 user/me를 재조회해야 한다.
    return getSignedUrl(
      this.s3Client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
      { expiresIn: this.signedUrlExpiresIn },
    );
  }

  // 게시글 조회 권한을 확인한 서비스에서만 호출한다.
  async createPostAudioPlaybackUrl(
    objectKey: string,
  ): Promise<{ url: string; expiresAt: string }> {
    // 서버가 생성하는 음성 전용 경로만 허용한다.
    const validKey =
      /^post-audio\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.m4a$/i;

    if (!validKey.test(objectKey)) {
      throw new InternalServerErrorException(
        '음성 파일 저장 경로가 올바르지 않습니다.',
      );
    }

    const expiresIn = POST_AUDIO_LIMITS.playbackUrlTtlSeconds;

    // AWS 서명의 초 단위 시각과 응답 만료 시각을 맞춘다.
    const signingDate = new Date(Math.floor(Date.now() / 1000) * 1000);

    try {
      const url = await getSignedUrl(
        this.s3Client,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          ResponseContentType: 'audio/mp4',
          ResponseCacheControl: 'private, no-store',
        }),
        {
          expiresIn,
          signingDate,
        },
      );

      return {
        url,
        expiresAt: new Date(
          signingDate.getTime() + expiresIn * 1000,
        ).toISOString(),
      };
    } catch {
      // AWS 내부 오류나 자격 증명을 외부에 노출하지 않는다.
      throw new ServiceUnavailableException(
        '음성 재생 주소를 생성하지 못했습니다.',
      );
    }
  }
}
