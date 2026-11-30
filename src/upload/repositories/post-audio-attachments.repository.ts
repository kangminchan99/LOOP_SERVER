import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';
import { PostAudioAttachment } from '../entities/post-audio-attachment.entity';
import { PostAudioAttachmentStatus } from '../types/post-audio-attachment-status';

// Service에서 결정한 업로드 시작 정보만 받는다.
export type CreatePostAudioUploadInput = {
  ownerId: number;
  objectKey: string;
  expiresAt: Date;
};

// 검증·S3 저장을 마친 뒤 Service에서 전달할 정보
export type CompletePostAudioUploadInput = {
  attachmentId: string;
  ownerId: number;
  durationMs: number;
  sizeBytes: number;
};

@Injectable()
export class PostAudioAttachmentsRepository {
  // S3 업로드 전에 파일의 소유자와 저장 경로를 기록한다.
  createUploading(
    manager: EntityManager,
    input: CreatePostAudioUploadInput,
  ): Promise<PostAudioAttachment> {
    // 엔티티 객체 생성. 아직 DB에 저장하지 않는다.
    const attachment = manager.create(PostAudioAttachment, {
      ownerId: input.ownerId,
      objectKey: input.objectKey,
      expiresAt: input.expiresAt,

      status: PostAudioAttachmentStatus.UPLOADING,

      // 업로드 완료 전이며 게시글에도 아직 연결되지 않았다.
      durationMs: null,
      sizeBytes: null,
      postId: null,
    });

    // INSERT를 실행하고 생성된 ID가 포함된 엔티티를 반환한다.
    return manager.save(PostAudioAttachment, attachment);
  }

  // 유효한 업로드만 게시글에 연결 가능한 상태로 전환한다.
  async markReady(
    manager: EntityManager,
    input: CompletePostAudioUploadInput,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(PostAudioAttachment)
      .set({
        status: PostAudioAttachmentStatus.READY,
        durationMs: input.durationMs,
        sizeBytes: input.sizeBytes,
      })
      .where('id = :attachmentId', {
        attachmentId: input.attachmentId,
      })
      .andWhere('"ownerId" = :ownerId', {
        ownerId: input.ownerId,
      })
      .andWhere('status = :status', {
        status: PostAudioAttachmentStatus.UPLOADING,
      })
      .andWhere('"postId" IS NULL')
      .andWhere('"expiresAt" > clock_timestamp()')
      .execute();

    // 조건을 만족한 첨부 한 건이 변경됐는지 확인한다.
    return result.affected === 1;
  }

  // 아직 게시글에 연결되지 않은 업로드만 삭제 대상으로 전환한다.
  async markUploadForDeletion(
    manager: EntityManager,
    attachmentId: string,
    ownerId: number,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(PostAudioAttachment)
      .set({
        status: PostAudioAttachmentStatus.DELETING,
      })
      .where('id = :attachmentId', { attachmentId })
      .andWhere('"ownerId" = :ownerId', { ownerId })
      .andWhere('"postId" IS NULL')
      .andWhere('status IN (:...statuses)', {
        statuses: [
          PostAudioAttachmentStatus.UPLOADING,
          PostAudioAttachmentStatus.READY,
        ],
      })
      .execute();

    return result.affected === 1;
  }

  // 만료됐고, 지금 정리를 시도할 수 있는 미연결 첨부만 조회한다.
  findExpiredUnattached(
    manager: EntityManager,
  ): Promise<PostAudioAttachment[]> {
    return manager
      .createQueryBuilder(PostAudioAttachment, 'attachment')
      .where('attachment.postId IS NULL')
      .andWhere('attachment.expiresAt <= clock_timestamp()')
      .andWhere(
        '(attachment.cleanupNextAttemptAt IS NULL ' +
          'OR attachment.cleanupNextAttemptAt <= clock_timestamp())',
      )
      .andWhere('attachment.status IN (:...statuses)', {
        statuses: [
          PostAudioAttachmentStatus.UPLOADING,
          PostAudioAttachmentStatus.READY,
          PostAudioAttachmentStatus.DELETING,
        ],
      })
      .orderBy('attachment.expiresAt', 'ASC')
      .addOrderBy('attachment.id', 'ASC')
      .take(POST_AUDIO_LIMITS.cleanupBatchSize)
      .getMany();
  }
  // 내부 정리 작업용. 여전히 만료·미연결 상태인지 확인하며 전환한다.
  async markExpiredForDeletion(
    manager: EntityManager,
    attachmentId: string,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(PostAudioAttachment)
      .set({
        status: PostAudioAttachmentStatus.DELETING,
      })
      .where('id = :attachmentId', { attachmentId })
      .andWhere('"postId" IS NULL')
      .andWhere('"expiresAt" <= clock_timestamp()')
      .andWhere(
        '("cleanupNextAttemptAt" IS NULL ' +
          'OR "cleanupNextAttemptAt" <= clock_timestamp())',
      )
      .andWhere('status IN (:...statuses)', {
        statuses: [
          PostAudioAttachmentStatus.UPLOADING,
          PostAudioAttachmentStatus.READY,
          PostAudioAttachmentStatus.DELETING,
        ],
      })
      .execute();

    return result.affected === 1;
  }

  // S3 정리 성공 후에도 삭제 조건이 유지되는 기록만 제거한다.
  async deleteAfterStorageCleanup(
    manager: EntityManager,
    attachmentId: string,
    objectKey: string,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .delete()
      .from(PostAudioAttachment)
      .where('id = :attachmentId', { attachmentId })
      .andWhere('"objectKey" = :objectKey', { objectKey })
      .andWhere('status = :status', {
        status: PostAudioAttachmentStatus.DELETING,
      })
      .andWhere('"postId" IS NULL')
      .andWhere('"expiresAt" <= clock_timestamp()')
      .execute();

    return result.affected === 1;
  }

  // 실패한 정리 작업의 재시도 정보를 한 번의 UPDATE로 저장한다.
  async scheduleCleanupRetry(
    manager: EntityManager,
    attachmentId: string,
    objectKey: string,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(PostAudioAttachment)
      .set({
        cleanupAttempts: () => '"cleanupAttempts" + 1',

        // 증가 전 횟수로 간격을 계산한다.
        // 지수 계산은 제한하고, 최종 간격도 최대 1시간으로 제한한다.
        cleanupNextAttemptAt: () => `
        clock_timestamp() + (
          LEAST(
            :retryBaseMs * POWER(2, LEAST("cleanupAttempts", 10)),
            :retryMaxMs
          ) * INTERVAL '1 millisecond'
        )
      `,
      })
      .where('id = :attachmentId', { attachmentId })
      .andWhere('"objectKey" = :objectKey', { objectKey })
      .andWhere('status = :status', {
        status: PostAudioAttachmentStatus.DELETING,
      })
      .andWhere('"postId" IS NULL')
      .andWhere('"expiresAt" <= clock_timestamp()')
      .setParameters({
        retryBaseMs: POST_AUDIO_LIMITS.cleanupRetryBaseMs,
        retryMaxMs: POST_AUDIO_LIMITS.cleanupRetryMaxMs,
      })
      .execute();

    return result.affected === 1;
  }

  // 반드시 Service의 트랜잭션 안에서 전달받은 manager를 사용한다.
  findOwnedByIdForUpdate(
    manager: EntityManager,
    attachmentId: string,
    ownerId: number,
  ): Promise<PostAudioAttachment | null> {
    return manager.findOne(PostAudioAttachment, {
      where: {
        id: attachmentId,
        ownerId,
      },
      lock: {
        mode: 'pessimistic_write',
      },
    });
  }

  // 게시글 저장과 동일한 트랜잭션 안에서 호출한다.
  async markAttached(
    manager: EntityManager,
    attachmentId: string,
    ownerId: number,
    postId: number,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(PostAudioAttachment)
      .set({
        status: PostAudioAttachmentStatus.ATTACHED,
        postId,
      })
      .where('id = :attachmentId', { attachmentId })
      .andWhere('"ownerId" = :ownerId', { ownerId })
      .andWhere('status = :status', {
        status: PostAudioAttachmentStatus.READY,
      })
      .andWhere('"postId" IS NULL')
      .andWhere('"expiresAt" > clock_timestamp()')
      .andWhere('"durationMs" IS NOT NULL')
      .andWhere('"sizeBytes" IS NOT NULL')
      .execute();

    return result.affected === 1;
  }

  // 게시글에 연결이 완료된 음성만 조회한다.
  findAttachedByPostId(
    manager: EntityManager,
    postId: number,
  ): Promise<PostAudioAttachment | null> {
    return manager.findOneBy(PostAudioAttachment, {
      postId,
      status: PostAudioAttachmentStatus.ATTACHED,
    });
  }

  // 반드시 게시글 삭제와 같은 트랜잭션 안에서 호출한다.
  async detachForPostDeletion(
    manager: EntityManager,
    postId: number,
  ): Promise<number> {
    const result = await manager
      .createQueryBuilder()
      .update(PostAudioAttachment)
      .set({
        status: PostAudioAttachmentStatus.DELETING,
        postId: null,

        // 업로드 기한과 관계없이 정리 대상으로 만든다.
        expiresAt: () => 'clock_timestamp()',

        // 게시글 삭제로 시작하는 정리 시도는 초기화한다.
        cleanupAttempts: 0,
        cleanupNextAttemptAt: null,
      })
      .where('"postId" = :postId', { postId })
      .andWhere('status = :status', {
        status: PostAudioAttachmentStatus.ATTACHED,
      })
      .execute();

    return result.affected ?? 0;
  }
}
