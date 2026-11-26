import {
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { assertRestoreWritesAllowed } from '../../config/restore.config';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';
import type { PostAudioUploadResponseDto } from '../dto/post-audio-upload-response.dto';
import type { PostAudioAttachment } from '../entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from '../repositories/post-audio-attachments.repository';
import { PostAudioValidationService } from './post-audio-validation.service';
import { UploadService } from './upload/upload.service';

@Injectable()
export class PostAudioUploadService {
  private readonly logger = new Logger(PostAudioUploadService.name);
  private activeUploads = 0;

  constructor(
    private readonly dataSource: DataSource,
    private readonly attachmentsRepository: PostAudioAttachmentsRepository,
    private readonly validationService: PostAudioValidationService,
    private readonly storageService: UploadService,
    private readonly config: ConfigService,
  ) {}

  async upload(
    ownerId: number,
    buffer: Buffer,
  ): Promise<PostAudioUploadResponseDto> {
    // 복원 중에는 파일 검사나 첨부 원장 생성도 시작하지 않는다.
    assertRestoreWritesAllowed(this.config);
    if (!Number.isSafeInteger(ownerId) || ownerId <= 0) {
      throw new UnauthorizedException('유효한 사용자 정보가 없습니다.');
    }

    // 검사뿐 아니라 S3 저장까지 포함한 동시 작업 수를 제한한다.
    if (this.activeUploads >= POST_AUDIO_LIMITS.maxConcurrentUploads) {
      throw new ServiceUnavailableException(
        '음성 업로드 요청이 많습니다. 잠시 후 다시 시도해주세요.',
      );
    }

    this.activeUploads += 1;
    let attachment: PostAudioAttachment | undefined;

    try {
      // 1. 파일 검증. 실패하면 DB 기록이나 S3 객체를 만들지 않는다.
      const validated = await this.validationService.validate(buffer);

      // 2. 파일 경로와 만료 시각은 서버가 결정한다.
      const objectKey = `post-audio/${randomUUID()}.m4a`;
      const expiresAt = new Date(Date.now() + POST_AUDIO_LIMITS.pendingTtlMs);

      // 3. S3 요청 전에 파일을 추적할 DB 기록을 남긴다.
      attachment = await this.attachmentsRepository.createUploading(
        this.dataSource.manager,
        {
          ownerId,
          objectKey,
          expiresAt,
        },
      );

      // 4. 검증한 바이트를 S3에 저장한다.
      await this.storageService.uploadPostAudioFile(
        attachment.objectKey,
        buffer,
      );

      // 5. 아직 유효한 업로드인지 조건을 확인하며 READY로 전환한다.
      const ready = await this.attachmentsRepository.markReady(
        this.dataSource.manager,
        {
          attachmentId: attachment.id,
          ownerId,
          durationMs: validated.durationMs,
          sizeBytes: validated.sizeBytes,
        },
      );

      if (!ready) {
        throw new ServiceUnavailableException(
          '음성 첨부를 완료하지 못했습니다. 다시 시도해주세요.',
        );
      }

      // 6. 내부 저장 경로 대신 첨부 ID와 검증 결과만 반환한다.
      return {
        audioAttachmentId: attachment.id,
        durationMs: validated.durationMs,
        sizeBytes: validated.sizeBytes,
        expiresAt: attachment.expiresAt.toISOString(),
      };
    } catch (error: unknown) {
      // 실패한 첨부는 경로를 보존한 채 정리 대상으로 표시한다.
      if (attachment !== undefined) {
        try {
          const marked = await this.attachmentsRepository.markUploadForDeletion(
            this.dataSource.manager,
            attachment.id,
            ownerId,
          );

          if (!marked) {
            this.logger.warn('음성 첨부 정리 대상 전환 여부 확인 필요');
          }
        } catch {
          this.logger.warn('음성 첨부 정리 대상 전환 실패');
        }
      }

      if (error instanceof HttpException) {
        throw error;
      }

      throw new ServiceUnavailableException(
        '음성 업로드를 완료하지 못했습니다.',
      );
    } finally {
      this.activeUploads -= 1;
    }
  }
}
