import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PostAudioAttachment } from '../entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from '../repositories/post-audio-attachments.repository';
import { PostAudioCleanupService } from './post-audio-cleanup.service';
import { UploadService } from './upload/upload.service';

describe('PostAudioCleanupService', () => {
  let service: PostAudioCleanupService;
  const restoreMode = jest.fn<unknown, [string]>();
  const warn = jest.fn<void, [string]>();
  const dataSource = { manager: {} };
  const first = Object.assign(new PostAudioAttachment(), {
    id: '00000000-0000-4000-8000-000000000001',
    objectKey: 'post-audio/first.m4a',
  });
  const second = Object.assign(new PostAudioAttachment(), {
    id: '00000000-0000-4000-8000-000000000002',
    objectKey: 'post-audio/second.m4a',
  });
  const repository: jest.Mocked<
    Pick<
      PostAudioAttachmentsRepository,
      | 'findExpiredUnattached'
      | 'markExpiredForDeletion'
      | 'deleteAfterStorageCleanup'
      | 'scheduleCleanupRetry'
    >
  > = {
    findExpiredUnattached: jest.fn(),
    markExpiredForDeletion: jest.fn(),
    deleteAfterStorageCleanup: jest.fn(),
    scheduleCleanupRetry: jest.fn(),
  };
  const storage: jest.Mocked<Pick<UploadService, 'deletePostAudioFile'>> = {
    deletePostAudioFile: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    restoreMode.mockImplementation((key) =>
      key === 'EXTERNAL_EFFECTS_ENABLED' ? 'true' : undefined,
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(warn);
    repository.findExpiredUnattached.mockResolvedValue([first]);
    repository.markExpiredForDeletion.mockResolvedValue(true);
    repository.deleteAfterStorageCleanup.mockResolvedValue(true);
    repository.scheduleCleanupRetry.mockResolvedValue(true);
    storage.deletePostAudioFile.mockResolvedValue(undefined);
    const module = await Test.createTestingModule({
      providers: [
        PostAudioCleanupService,
        { provide: ConfigService, useValue: { get: restoreMode } },
        { provide: DataSource, useValue: dataSource },
        { provide: PostAudioAttachmentsRepository, useValue: repository },
        { provide: UploadService, useValue: storage },
      ],
    }).compile();
    service = module.get(PostAudioCleanupService);
  });

  afterEach(() => jest.restoreAllMocks());

  it('복원 모드에서는 원장 조회·변경·S3 삭제를 시작하지 않는다', async () => {
    restoreMode.mockReturnValue('true');
    await expect(service.runBatch()).resolves.toBeNull();
    expect(repository.findExpiredUnattached).not.toHaveBeenCalled();
    expect(repository.markExpiredForDeletion).not.toHaveBeenCalled();
    expect(repository.deleteAfterStorageCleanup).not.toHaveBeenCalled();
    expect(repository.scheduleCleanupRetry).not.toHaveBeenCalled();
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
  });

  it('외부 작업 비활성화 시 DB 조회·변경·재시도와 S3 삭제를 모두 건너뛴다', async () => {
    restoreMode.mockImplementation((key) =>
      key === 'EXTERNAL_EFFECTS_ENABLED' ? 'false' : undefined,
    );
    await expect(service.runBatch()).resolves.toBeNull();
    for (const method of Object.values(repository)) {
      expect(method).not.toHaveBeenCalled();
    }
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    // 건너뛴 호출이 실행 잠금을 남기지 않는다.
    restoreMode.mockImplementation((key) =>
      key === 'EXTERNAL_EFFECTS_ENABLED' ? 'true' : undefined,
    );
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
  });

  it.each<{ value: unknown }>([
    { value: undefined },
    { value: null },
    { value: '' },
    { value: 'TRUE' },
    { value: 'false ' },
    { value: true },
    { value: false },
  ])(
    '잘못된 외부 작업 설정 $value는 데이터 접근 전에 실패한다',
    async ({ value }) => {
      restoreMode.mockImplementation((key) =>
        key === 'EXTERNAL_EFFECTS_ENABLED' ? value : undefined,
      );
      await expect(service.runBatch()).rejects.toThrow(
        'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.',
      );
      for (const method of Object.values(repository)) {
        expect(method).not.toHaveBeenCalled();
      }
      expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    },
  );

  it('후보가 없으면 삭제 요청 없이 빈 결과를 반환한다', async () => {
    repository.findExpiredUnattached.mockResolvedValueOnce([]);
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 0,
      deleted: 0,
      skipped: 0,
      failed: 0,
    });
    expect(repository.findExpiredUnattached).toHaveBeenCalledWith(
      dataSource.manager,
    );
    expect(repository.markExpiredForDeletion).not.toHaveBeenCalled();
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    expect(repository.deleteAfterStorageCleanup).not.toHaveBeenCalled();
    expect(repository.scheduleCleanupRetry).not.toHaveBeenCalled();
  });

  it('상태 재확인 → S3 삭제 → 같은 ID·객체 키의 DB 기록 삭제 순서를 지킨다', async () => {
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
    expect(repository.markExpiredForDeletion).toHaveBeenCalledWith(
      dataSource.manager,
      first.id,
    );
    expect(storage.deletePostAudioFile).toHaveBeenCalledWith(first.objectKey);
    expect(repository.scheduleCleanupRetry).not.toHaveBeenCalled();
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledWith(
      dataSource.manager,
      first.id,
      first.objectKey,
    );
    expect(
      repository.findExpiredUnattached.mock.invocationCallOrder[0],
    ).toBeLessThan(
      repository.markExpiredForDeletion.mock.invocationCallOrder[0],
    );
    expect(
      repository.markExpiredForDeletion.mock.invocationCallOrder[0],
    ).toBeLessThan(storage.deletePostAudioFile.mock.invocationCallOrder[0]);
    expect(
      storage.deletePostAudioFile.mock.invocationCallOrder[0],
    ).toBeLessThan(
      repository.deleteAfterStorageCleanup.mock.invocationCallOrder[0],
    );
  });

  it('후보의 조건이 바뀌었으면 S3·DB 삭제를 모두 건너뛴다', async () => {
    repository.markExpiredForDeletion.mockResolvedValueOnce(false);
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 0,
      skipped: 1,
      failed: 0,
    });
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    expect(repository.deleteAfterStorageCleanup).not.toHaveBeenCalled();
    expect(repository.scheduleCleanupRetry).not.toHaveBeenCalled();
  });

  it('상태 전환에 실패하면 해당 객체의 S3·DB 삭제를 시도하지 않는다', async () => {
    repository.markExpiredForDeletion.mockRejectedValueOnce(
      new Error('DB failure'),
    );
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 0,
      skipped: 0,
      failed: 1,
    });
    expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
    expect(repository.deleteAfterStorageCleanup).not.toHaveBeenCalled();
  });

  it('S3 삭제 실패 기록은 보존하고 다음 후보는 계속 처리한다', async () => {
    repository.findExpiredUnattached.mockResolvedValueOnce([first, second]);
    storage.deletePostAudioFile.mockRejectedValueOnce(new Error('S3 failure'));
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 2,
      deleted: 1,
      skipped: 0,
      failed: 1,
    });
    expect(storage.deletePostAudioFile).toHaveBeenNthCalledWith(
      1,
      first.objectKey,
    );
    expect(storage.deletePostAudioFile).toHaveBeenNthCalledWith(
      2,
      second.objectKey,
    );
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledTimes(1);
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledWith(
      dataSource.manager,
      second.id,
      second.objectKey,
    );
    expect(repository.scheduleCleanupRetry).toHaveBeenCalledTimes(1);
    expect(repository.scheduleCleanupRetry).toHaveBeenCalledWith(
      dataSource.manager,
      first.id,
      first.objectKey,
    );
    expect(
      storage.deletePostAudioFile.mock.invocationCallOrder[0],
    ).toBeLessThan(repository.scheduleCleanupRetry.mock.invocationCallOrder[0]);
    expect(
      repository.scheduleCleanupRetry.mock.invocationCallOrder[0],
    ).toBeLessThan(
      repository.markExpiredForDeletion.mock.invocationCallOrder[1],
    );
  });

  it('S3 삭제 후 DB 삭제가 실패해도 다음 후보는 계속 처리한다', async () => {
    repository.findExpiredUnattached.mockResolvedValueOnce([first, second]);
    repository.deleteAfterStorageCleanup.mockRejectedValueOnce(
      new Error('DB failure'),
    );
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 2,
      deleted: 1,
      skipped: 0,
      failed: 1,
    });
    expect(storage.deletePostAudioFile).toHaveBeenCalledTimes(2);
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledTimes(2);
    expect(repository.scheduleCleanupRetry).toHaveBeenCalledWith(
      dataSource.manager,
      first.id,
      first.objectKey,
    );
    expect(
      repository.deleteAfterStorageCleanup.mock.invocationCallOrder[0],
    ).toBeLessThan(repository.scheduleCleanupRetry.mock.invocationCallOrder[0]);
  });

  it('재시도 정보 저장이 실패해도 원래 실패를 한 번만 집계하고 다음 후보를 정리한다', async () => {
    repository.findExpiredUnattached.mockResolvedValueOnce([first, second]);
    storage.deletePostAudioFile.mockRejectedValueOnce(new Error('S3 failure'));
    repository.scheduleCleanupRetry.mockRejectedValueOnce(
      new Error('Retry update failure'),
    );

    await expect(service.runBatch()).resolves.toEqual({
      scanned: 2,
      deleted: 1,
      skipped: 0,
      failed: 1,
    });
    expect(repository.scheduleCleanupRetry).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      `음성 첨부 재시도 정보 저장 실패: ${first.id}`,
    );
    expect(warn).toHaveBeenCalledWith(`음성 첨부 정리 실패: ${first.id}`);
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledTimes(1);
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledWith(
      dataSource.manager,
      second.id,
      second.objectKey,
    );
    // 내부 오류가 발생한 배치 이후에도 실행 잠금이 해제된다.
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
  });

  it('재시도 기록 대상이 없어도 다음 후보를 계속 정리한다', async () => {
    repository.findExpiredUnattached.mockResolvedValueOnce([first, second]);
    storage.deletePostAudioFile.mockRejectedValueOnce(new Error('S3 failure'));
    repository.scheduleCleanupRetry.mockResolvedValueOnce(false);

    await expect(service.runBatch()).resolves.toEqual({
      scanned: 2,
      deleted: 1,
      skipped: 0,
      failed: 1,
    });
    expect(repository.scheduleCleanupRetry).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalledWith(
      `음성 첨부 재시도 정보 저장 실패: ${first.id}`,
    );
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledWith(
      dataSource.manager,
      second.id,
      second.objectKey,
    );
  });

  it('DB 삭제 결과가 false이면 중복 정리 등을 고려해 skipped로 집계한다', async () => {
    repository.deleteAfterStorageCleanup.mockResolvedValueOnce(false);
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 0,
      skipped: 1,
      failed: 0,
    });
  });

  it('후보 조회 오류를 전달하고 다음 배치 실행은 다시 허용한다', async () => {
    const failure = new Error('Cannot read candidates');
    repository.findExpiredUnattached.mockRejectedValueOnce(failure);
    await expect(service.runBatch()).rejects.toBe(failure);
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
  });

  it('후보 조회가 진행 중이면 중복 배치를 시작하지 않는다', async () => {
    let resolve!: (rows: PostAudioAttachment[]) => void;
    const pending = new Promise<PostAudioAttachment[]>((done) => {
      resolve = done;
    });
    repository.findExpiredUnattached.mockReturnValueOnce(pending);
    const running = service.runBatch();
    try {
      await expect(service.runBatch()).resolves.toBeNull();
      expect(repository.findExpiredUnattached).toHaveBeenCalledTimes(1);
    } finally {
      resolve([]);
      await running;
    }
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
  });

  it('S3 삭제를 순차 실행하고 삭제 중에도 중복 배치를 차단한다', async () => {
    let release!: () => void;
    let notifyStarted!: () => void;
    const pending = new Promise<void>((done) => {
      release = done;
    });
    const started = new Promise<void>((done) => {
      notifyStarted = done;
    });
    repository.findExpiredUnattached.mockResolvedValueOnce([first, second]);
    storage.deletePostAudioFile.mockImplementationOnce(() => {
      notifyStarted();
      return pending;
    });
    const running = service.runBatch();
    await started;
    try {
      expect(storage.deletePostAudioFile).toHaveBeenCalledTimes(1);
      expect(repository.markExpiredForDeletion).toHaveBeenCalledTimes(1);
      expect(repository.deleteAfterStorageCleanup).not.toHaveBeenCalled();
      await expect(service.runBatch()).resolves.toBeNull();
      expect(repository.findExpiredUnattached).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await running;
    }
    await expect(running).resolves.toEqual({
      scanned: 2,
      deleted: 2,
      skipped: 0,
      failed: 0,
    });
    expect(storage.deletePostAudioFile).toHaveBeenCalledTimes(2);
  });

  it('실패한 첨부가 다음 배치에서도 조회되면 다시 정리할 수 있다', async () => {
    storage.deletePostAudioFile.mockRejectedValueOnce(
      new Error('Temporary failure'),
    );
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 0,
      skipped: 0,
      failed: 1,
    });
    expect(repository.deleteAfterStorageCleanup).not.toHaveBeenCalled();
    await expect(service.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
    expect(storage.deletePostAudioFile).toHaveBeenCalledTimes(2);
    expect(repository.deleteAfterStorageCleanup).toHaveBeenCalledTimes(1);
  });
});
