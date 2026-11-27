import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { getExternalEffectsEnabled } from '../../config/external-effects.config';
import { getRestoreMode } from '../../config/restore.config';
import { PostAudioAttachmentsRepository } from '../repositories/post-audio-attachments.repository';
import { UploadService } from './upload/upload.service';

export type PostAudioCleanupResult = {
  scanned: number;
  deleted: number;
  skipped: number;
  failed: number;
};

@Injectable()
export class PostAudioCleanupService {
  private readonly logger = new Logger(PostAudioCleanupService.name);
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly attachmentsRepository: PostAudioAttachmentsRepository,
    private readonly storageService: UploadService,
    private readonly config: ConfigService,
  ) {}

  // 같은 프로세스에서 이미 실행 중이면 이번 호출은 건너뛴다.
  async runBatch(): Promise<PostAudioCleanupResult | null> {
    // 복원 검증 중에는 정리하지 않는다.
    if (getRestoreMode(this.config)) return null;

    // 외부 작업을 껐으면 DB 조회·변경과 S3 삭제 전에 중단한다.
    if (!getExternalEffectsEnabled(this.config)) return null;

    // 같은 프로세스에서 중복 실행하지 않는다.
    if (this.running) return null;

    this.running = true;

    try {
      const candidates = await this.attachmentsRepository.findExpiredUnattached(
        this.dataSource.manager,
      );

      const result: PostAudioCleanupResult = {
        scanned: candidates.length,
        deleted: 0,
        skipped: 0,
        failed: 0,
      };

      // 한꺼번에 S3 요청을 보내지 않고 순차적으로 정리한다.
      for (const attachment of candidates) {
        try {
          // 1. 조회 이후에도 정리 조건을 만족하는지 다시 확인한다.
          const marked =
            await this.attachmentsRepository.markExpiredForDeletion(
              this.dataSource.manager,
              attachment.id,
            );

          if (!marked) {
            result.skipped += 1;
            continue;
          }

          // 2. S3 삭제가 성공해야 다음 DB 삭제로 진행한다.
          await this.storageService.deletePostAudioFile(attachment.objectKey);

          // 3. 같은 경로의 미연결 DELETING 기록만 삭제한다.
          const deleted =
            await this.attachmentsRepository.deleteAfterStorageCleanup(
              this.dataSource.manager,
              attachment.id,
              attachment.objectKey,
            );

          if (deleted) {
            result.deleted += 1;
          } else {
            // 다른 작업자가 먼저 정리했을 수도 있다.
            result.skipped += 1;
          }
        } catch {
          result.failed += 1;

          try {
            // 실패 횟수와 다음 정리 가능 시간을 저장한다.
            await this.attachmentsRepository.scheduleCleanupRetry(
              this.dataSource.manager,
              attachment.id,
              attachment.objectKey,
            );
          } catch {
            // 재시도 정보 저장이 실패해도 다음 첨부를 처리한다.
            this.logger.warn(
              `음성 첨부 재시도 정보 저장 실패: ${attachment.id}`,
            );
          }

          this.logger.warn(`음성 첨부 정리 실패: ${attachment.id}`);
        }
      }

      return result;
    } finally {
      // 후보 조회가 실패해도 다음 실행을 막지 않는다.
      this.running = false;
    }
  }
}
