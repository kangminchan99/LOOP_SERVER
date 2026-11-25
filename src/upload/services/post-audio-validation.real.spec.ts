import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';
import { PostAudioProbeService } from './post-audio-probe.service';
import { PostAudioValidationService } from './post-audio-validation.service';

const execFileAsync = promisify(execFile);

// 일반 테스트에서는 건너뛰고, 명시적으로 요청했을 때만 실행한다.
const describeReal =
  process.env.RUN_AUDIO_PROBE_REAL_TESTS === 'true' ? describe : describe.skip;

// 무음 AAC-LC 파일을 생성한다. 외부 파일은 다운로드하지 않는다.
async function createAudio(filePath: string, seconds: number) {
  await execFileAsync(
    process.env.FFMPEG_PATH ?? 'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=mono',
      '-t',
      String(seconds),
      '-c:a',
      'aac',
      '-profile:a',
      'aac_low',
      '-threads',
      '1',
      '-movflags',
      '+faststart',
      filePath,
    ],
    {
      timeout: 10_000,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
    },
  );
}

describeReal('실제 음성 파일 검증', () => {
  let directory: string | undefined;
  let normalAudio: Buffer;
  let longAudio: Buffer;
  let service: PostAudioValidationService;

  beforeAll(async () => {
    const probe = new PostAudioProbeService(
      new ConfigService({
        FFPROBE_PATH: process.env.FFPROBE_PATH ?? 'ffprobe',
      }),
    );

    service = new PostAudioValidationService(probe);

    directory = await mkdtemp(join(tmpdir(), 'loop-audio-real-test-'));

    const normalPath = join(directory, 'normal.m4a');
    const longPath = join(directory, 'long.m4a');

    await createAudio(normalPath, 1);
    await createAudio(longPath, 61);

    normalAudio = await readFile(normalPath);
    longAudio = await readFile(longPath);
  }, 30_000);

  afterAll(async () => {
    // 이번 테스트에서 만든 임시 폴더만 정리한다.
    if (directory !== undefined) {
      await rm(directory, {
        recursive: true,
        force: true,
      });
    }
  });

  it('실제 AAC-LC 파일을 읽고 길이와 크기를 반환한다', async () => {
    const result = await service.validate(normalAudio);

    expect(result.durationMs).toBeGreaterThan(0);
    expect(result.durationMs).toBeLessThanOrEqual(1100);
    expect(result.sizeBytes).toBe(normalAudio.length);
  });

  it('음성이 아닌 바이트를 거절한다', async () => {
    await expect(
      service.validate(Buffer.from('not an audio file')),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('용량이 작더라도 61초 음성은 길이 제한으로 거절한다', async () => {
    expect(longAudio.length).toBeLessThanOrEqual(
      POST_AUDIO_LIMITS.maxSizeBytes,
    );

    await expect(service.validate(longAudio)).rejects.toThrow(
      '음성은 최대 60초까지',
    );
  });
});
