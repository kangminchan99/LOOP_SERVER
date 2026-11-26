import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PostAudioAttachment } from '../entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from '../repositories/post-audio-attachments.repository';
import { PostAudioUploadService } from './post-audio-upload.service';
import { PostAudioValidationService } from './post-audio-validation.service';
import { UploadService } from './upload/upload.service';

describe('PostAudioUploadService', () => {
  let service: PostAudioUploadService;
  const restoreMode = jest.fn<unknown, [string]>();

  const ownerId = 1;
  const attachmentId = '77f552b2-12cb-49ea-8c48-a79ca73bb659';
  const buffer = Buffer.from('fake audio bytes');
  const checked = {
    durationMs: 5000,
    sizeBytes: buffer.length,
  };

  // 실제 DB 연결 대신 전달 여부를 확인할 가짜 manager를 사용한다.
  const dataSource = { manager: {} };

  const attachments: jest.Mocked<
    Pick<
      PostAudioAttachmentsRepository,
      'createUploading' | 'markReady' | 'markUploadForDeletion'
    >
  > = {
    createUploading: jest.fn(),
    markReady: jest.fn(),
    markUploadForDeletion: jest.fn(),
  };

  const validation: jest.Mocked<Pick<PostAudioValidationService, 'validate'>> =
    {
      validate: jest.fn(),
    };

  const storage: jest.Mocked<
    Pick<UploadService, 'uploadPostAudioFile' | 'deletePostAudioFile'>
  > = {
    uploadPostAudioFile: jest.fn(),
    deletePostAudioFile: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    restoreMode.mockReturnValue(undefined);

    validation.validate.mockResolvedValue(checked);

    // 생성 시 전달받은 경로·만료 시각을 반환값에도 반영한다.
    attachments.createUploading.mockImplementation((_manager, input) =>
      Promise.resolve(
        Object.assign(new PostAudioAttachment(), {
          ...input,
          id: attachmentId,
        }),
      ),
    );

    attachments.markReady.mockResolvedValue(true);
    attachments.markUploadForDeletion.mockResolvedValue(true);
    storage.uploadPostAudioFile.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        PostAudioUploadService,
        { provide: ConfigService, useValue: { get: restoreMode } },
        { provide: DataSource, useValue: dataSource },
        {
          provide: PostAudioAttachmentsRepository,
          useValue: attachments,
        },
        {
          provide: PostAudioValidationService,
          useValue: validation,
        },
        { provide: UploadService, useValue: storage },
      ],
    }).compile();

    service = module.get(PostAudioUploadService);
  });

  it('복원 모드에서는 검사·DB 원장·S3 변경 전에 차단한다', async () => {
    restoreMode.mockReturnValue('true');
    await expect(service.upload(ownerId, buffer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(validation.validate).not.toHaveBeenCalled();
    expect(attachments.createUploading).not.toHaveBeenCalled();
    expect(attachments.markReady).not.toHaveBeenCalled();
    expect(attachments.markUploadForDeletion).not.toHaveBeenCalled();
    expect(storage.uploadPostAudioFile).not.toHaveBeenCalled();
  });

  it('검증 → DB 기록 → S3 저장 → READY 순서로 실행한다', async () => {
    const result = await service.upload(ownerId, buffer);

    const input = attachments.createUploading.mock.calls[0][1];

    expect(validation.validate).toHaveBeenCalledWith(buffer);
    expect(input.ownerId).toBe(ownerId);
    expect(input.objectKey).toMatch(/^post-audio\/[0-9a-f-]{36}\.m4a$/);

    expect(storage.uploadPostAudioFile).toHaveBeenCalledWith(
      input.objectKey,
      buffer,
    );

    expect(attachments.markReady).toHaveBeenCalledWith(dataSource.manager, {
      attachmentId,
      ownerId,
      durationMs: checked.durationMs,
      sizeBytes: checked.sizeBytes,
    });

    // 호출 순서도 검사한다.
    expect(validation.validate.mock.invocationCallOrder[0]).toBeLessThan(
      attachments.createUploading.mock.invocationCallOrder[0],
    );

    expect(
      attachments.createUploading.mock.invocationCallOrder[0],
    ).toBeLessThan(storage.uploadPostAudioFile.mock.invocationCallOrder[0]);

    expect(
      storage.uploadPostAudioFile.mock.invocationCallOrder[0],
    ).toBeLessThan(attachments.markReady.mock.invocationCallOrder[0]);

    expect(result).toEqual({
      audioAttachmentId: attachmentId,
      ...checked,
      expiresAt: input.expiresAt.toISOString(),
    });

    expect(attachments.markUploadForDeletion).not.toHaveBeenCalled();
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
  });

  it('파일 검증 실패 시 DB 기록이나 S3 객체를 만들지 않는다', async () => {
    const failure = new BadRequestException('지원하지 않는 파일');
    validation.validate.mockRejectedValueOnce(failure);

    await expect(service.upload(ownerId, buffer)).rejects.toBe(failure);

    expect(attachments.createUploading).not.toHaveBeenCalled();
    expect(storage.uploadPostAudioFile).not.toHaveBeenCalled();
    expect(attachments.markUploadForDeletion).not.toHaveBeenCalled();
  });

  it('DB 기록 생성 실패 시 S3 저장을 시도하지 않는다', async () => {
    attachments.createUploading.mockRejectedValueOnce(
      new Error('DB unavailable'),
    );

    await expect(service.upload(ownerId, buffer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(storage.uploadPostAudioFile).not.toHaveBeenCalled();
    expect(attachments.markReady).not.toHaveBeenCalled();
    expect(attachments.markUploadForDeletion).not.toHaveBeenCalled();
  });

  it.each(['S3', 'READY'])(
    '%s 단계 실패 시 첨부를 정리 대상으로 표시한다',
    async (stage) => {
      if (stage === 'S3') {
        storage.uploadPostAudioFile.mockRejectedValueOnce(
          new ServiceUnavailableException('S3 failure'),
        );
      } else {
        attachments.markReady.mockResolvedValueOnce(false);
      }

      await expect(service.upload(ownerId, buffer)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );

      expect(attachments.markUploadForDeletion).toHaveBeenCalledWith(
        dataSource.manager,
        attachmentId,
        ownerId,
      );

      // 여기서는 S3 파일을 즉시 삭제하지 않고 기록을 남긴다.
      expect(storage.deletePostAudioFile).not.toHaveBeenCalled();

      if (stage === 'S3') {
        expect(attachments.markReady).not.toHaveBeenCalled();
      }
    },
  );

  it('S3 저장 중에도 동시 업로드 제한을 유지하고 완료 후 자리를 반환한다', async () => {
    let release!: () => void;
    let notifyStarted!: () => void;

    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bothStarted = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    let started = 0;

    storage.uploadPostAudioFile.mockImplementation(() => {
      started += 1;
      if (started === 2) notifyStarted();
      return pending;
    });

    const first = service.upload(ownerId, buffer);
    const second = service.upload(ownerId, buffer);

    // 검증이 끝나고 두 요청 모두 S3 저장을 기다리는 상황을 만든다.
    await bothStarted;

    try {
      await expect(service.upload(ownerId, buffer)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      // 거절된 요청이 업로드 자리를 잘못 반환하지 않아야 한다.
      await expect(service.upload(ownerId, buffer)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );

      expect(validation.validate).toHaveBeenCalledTimes(2);
      expect(storage.uploadPostAudioFile).toHaveBeenCalledTimes(2);
    } finally {
      release();
      await Promise.all([first, second]);
    }

    storage.uploadPostAudioFile.mockResolvedValue(undefined);
    // 완료 후 두 자리 모두 다시 사용할 수 있어야 한다.
    const results = await Promise.all([
      service.upload(ownerId, buffer),
      service.upload(ownerId, buffer),
    ]);
    expect(results).toHaveLength(2);
    expect(storage.uploadPostAudioFile).toHaveBeenCalledTimes(4);
  });

  it.each(['변경된 행 없음', 'DB 오류'])(
    '정리 대상 전환 실패(%s)에도 원래 오류와 업로드 자리 반환을 유지한다',
    async (reason) => {
      const warning = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      try {
        const originalError = new ServiceUnavailableException(
          '원래 S3 저장 실패',
        );
        storage.uploadPostAudioFile.mockRejectedValueOnce(originalError);

        if (reason === '변경된 행 없음') {
          attachments.markUploadForDeletion.mockResolvedValueOnce(false);
        } else {
          attachments.markUploadForDeletion.mockRejectedValueOnce(
            new Error('Cleanup DB unavailable'),
          );
        }

        // 정리 실패가 원래 업로드 오류를 덮어쓰지 않아야 한다.
        await expect(service.upload(ownerId, buffer)).rejects.toBe(
          originalError,
        );
        expect(attachments.markUploadForDeletion).toHaveBeenCalledWith(
          dataSource.manager,
          attachmentId,
          ownerId,
        );
        expect(warning).toHaveBeenCalled();
        expect(storage.deletePostAudioFile).not.toHaveBeenCalled();

        // 오류 처리 후에도 동시 업로드 자리 두 개가 모두 복구된다.
        storage.uploadPostAudioFile.mockResolvedValue(undefined);
        const results = await Promise.all([
          service.upload(ownerId, buffer),
          service.upload(ownerId, buffer),
        ]);
        expect(results).toHaveLength(2);
      } finally {
        warning.mockRestore();
      }
    },
  );
});
