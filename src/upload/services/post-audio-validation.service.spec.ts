import {
  BadRequestException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';
import { PostAudioProbeService } from './post-audio-probe.service';
import { PostAudioValidationService } from './post-audio-validation.service';

// 실제 디스크에는 파일을 만들거나 삭제하지 않는다.
jest.mock('node:fs/promises', () => ({
  mkdtemp: jest.fn(),
  writeFile: jest.fn(),
  rm: jest.fn(),
}));

const directory = '/tmp/loop-post-audio-test';
const buffer = Buffer.from('fake audio bytes');

function createMetadata() {
  return {
    format: {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      duration: '5.000',
    },
    streams: [
      {
        codec_type: 'audio',
        codec_name: 'aac',
        profile: 'LC',
        duration: '5.000',
      },
    ],
  };
}

describe('PostAudioValidationService', () => {
  const probe = new PostAudioProbeService(new ConfigService());
  const inspect = jest.spyOn(probe, 'inspect');
  let service: PostAudioValidationService;

  beforeEach(() => {
    jest.resetAllMocks();

    jest.mocked(mkdtemp).mockResolvedValue(directory);
    jest.mocked(writeFile).mockResolvedValue(undefined);
    jest.mocked(rm).mockResolvedValue(undefined);
    inspect.mockResolvedValue(createMetadata());

    service = new PostAudioValidationService(probe);
  });

  it('검사 성공 시 길이·크기를 반환하고 임시 폴더를 정리한다', async () => {
    await expect(service.validate(buffer)).resolves.toEqual({
      durationMs: 5000,
      sizeBytes: buffer.length,
    });

    expect(writeFile).toHaveBeenCalledWith(
      join(directory, 'recording.m4a'),
      buffer,
      { flag: 'wx', mode: 0o600 },
    );

    expect(inspect).toHaveBeenCalledWith(join(directory, 'recording.m4a'));

    expect(rm).toHaveBeenCalledWith(directory, {
      recursive: true,
      force: true,
    });
  });

  it('빈 파일은 임시 저장 전에 거절한다', async () => {
    await expect(service.validate(Buffer.alloc(0))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(mkdtemp).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });

  it('2MiB를 초과하면 임시 저장 전에 거절한다', async () => {
    const oversized = Buffer.alloc(POST_AUDIO_LIMITS.maxSizeBytes + 1);

    await expect(service.validate(oversized)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );

    expect(mkdtemp).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });

  it.each([-1, 0])(
    '2MiB 상한 대비 %i바이트 파일은 검사하고 정리한다',
    async (offset) => {
      // 실제 바이트 크기는 확인하되 파일 형식 검사 결과는 가짜로 제공한다.
      const boundaryBuffer = Buffer.alloc(
        POST_AUDIO_LIMITS.maxSizeBytes + offset,
      );

      await expect(service.validate(boundaryBuffer)).resolves.toEqual({
        durationMs: 5000,
        sizeBytes: boundaryBuffer.length,
      });
      expect(writeFile).toHaveBeenCalledWith(
        join(directory, 'recording.m4a'),
        boundaryBuffer,
        { flag: 'wx', mode: 0o600 },
      );
      expect(inspect).toHaveBeenCalledTimes(1);
      expect(rm).toHaveBeenCalledWith(directory, {
        recursive: true,
        force: true,
      });
    },
  );

  it('허용하지 않는 코덱이면 거절하고 임시 폴더를 정리한다', async () => {
    const metadata = createMetadata();
    metadata.streams[0].codec_name = 'mp3';
    inspect.mockResolvedValueOnce(metadata);

    await expect(service.validate(buffer)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(rm).toHaveBeenCalledWith(directory, {
      recursive: true,
      force: true,
    });
  });

  it('임시 파일 저장에 실패해도 생성한 폴더를 정리한다', async () => {
    jest.mocked(writeFile).mockRejectedValueOnce(new Error('Disk error'));

    await expect(service.validate(buffer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(inspect).not.toHaveBeenCalled();
    expect(rm).toHaveBeenCalledWith(directory, {
      recursive: true,
      force: true,
    });
  });

  it('검사 서비스의 오류는 유지하고 임시 폴더를 정리한다', async () => {
    const failure = new ServiceUnavailableException('검사 실패');
    inspect.mockRejectedValueOnce(failure);

    await expect(service.validate(buffer)).rejects.toBe(failure);

    expect(rm).toHaveBeenCalledWith(directory, {
      recursive: true,
      force: true,
    });
  });

  it('동시 검사 제한을 넘으면 파일을 만들지 않고 종료 후 다시 허용한다', async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise<unknown>((resolve) => {
      finish = resolve;
    });

    inspect.mockReturnValue(pending);

    const first = service.validate(buffer);
    const second = service.validate(buffer);

    await expect(service.validate(buffer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    // 세 번째 요청은 임시 폴더를 만들지 않았다.
    expect(mkdtemp).toHaveBeenCalledTimes(2);

    finish(createMetadata());
    await Promise.all([first, second]);

    expect(rm).toHaveBeenCalledTimes(2);

    inspect.mockResolvedValue(createMetadata());

    await expect(service.validate(buffer)).resolves.toEqual({
      durationMs: 5000,
      sizeBytes: buffer.length,
    });
  });
});
