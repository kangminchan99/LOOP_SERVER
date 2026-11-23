import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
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
}
