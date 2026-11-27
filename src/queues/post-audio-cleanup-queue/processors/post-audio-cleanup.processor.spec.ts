import type { Job } from 'bullmq';
import type { PostAudioCleanupResult } from '../../../upload/services/post-audio-cleanup.service';
import { PostAudioCleanupService } from '../../../upload/services/post-audio-cleanup.service';
import { CLEANUP_EXPIRED_POST_AUDIO_JOB } from '../post-audio-cleanup-queue.constants';
import { PostAudioCleanupProcessor } from './post-audio-cleanup.processor';

describe('PostAudioCleanupProcessor', () => {
  const runBatch = jest.fn<Promise<PostAudioCleanupResult | null>, []>();
  const processor = new PostAudioCleanupProcessor({
    runBatch,
  } as unknown as PostAudioCleanupService);
  const job = (name: string) =>
    ({ name }) as Job<unknown, PostAudioCleanupResult | null, string>;

  beforeEach(() => runBatch.mockReset());

  it('허용된 작업만 배치에 전달하고 집계 결과를 반환한다', async () => {
    const result = { scanned: 2, deleted: 1, skipped: 0, failed: 1 };
    runBatch.mockResolvedValueOnce(result);
    await expect(
      processor.process(job(CLEANUP_EXPIRED_POST_AUDIO_JOB)),
    ).resolves.toBe(result);
    expect(runBatch).toHaveBeenCalledTimes(1);
    expect(runBatch).toHaveBeenCalledWith();
  });

  it('배치가 차단되면 null을 그대로 반환한다', async () => {
    runBatch.mockResolvedValueOnce(null);
    await expect(
      processor.process(job(CLEANUP_EXPIRED_POST_AUDIO_JOB)),
    ).resolves.toBeNull();
  });

  it('잘못된 작업 이름이면 배치를 실행하지 않는다', async () => {
    await expect(processor.process(job('unknown-job'))).rejects.toThrow(
      '지원하지 않는 음성 정리 작업입니다.',
    );
    expect(runBatch).not.toHaveBeenCalled();
  });

  it('배치 전체 오류는 큐가 재시도할 수 있도록 전파한다', async () => {
    const failure = new Error('후보 조회 실패');
    runBatch.mockRejectedValueOnce(failure);
    await expect(
      processor.process(job(CLEANUP_EXPIRED_POST_AUDIO_JOB)),
    ).rejects.toBe(failure);
  });
});
