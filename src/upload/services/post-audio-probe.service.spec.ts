import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PostAudioProbeService } from './post-audio-probe.service';

// Service가 사용하는 비동기 실행 함수를 가짜 함수로 교체한다.
jest.mock('node:child_process', () => ({
  execFile: Object.assign(jest.fn(), {
    [Symbol.for('nodejs.util.promisify.custom')]: jest.fn(),
  }),
}));

type ProbeOutput = {
  stdout: string;
  stderr: string;
};

const executeMock = Reflect.get(execFile, promisify.custom) as jest.Mock<
  Promise<ProbeOutput>,
  [string, string[], unknown]
>;

// 여기서는 파일 내용 검증이 아니라 실행 제어만 테스트한다.
const output: ProbeOutput = {
  stdout: '{"probe":"ok"}',
  stderr: '',
};

// 아직 끝나지 않은 검사를 만들고 finish()로 종료한다.
function createPendingProbe() {
  let resolve!: (value: ProbeOutput) => void;

  const promise = new Promise<ProbeOutput>((done) => {
    resolve = done;
  });

  return {
    promise,
    finish: () => resolve(output),
  };
}

describe('PostAudioProbeService', () => {
  let service: PostAudioProbeService;

  beforeEach(() => {
    executeMock.mockReset();

    service = new PostAudioProbeService(
      new ConfigService({ FFPROBE_PATH: 'ffprobe' }),
    );
  });

  it('두 개 검사 중에는 추가 요청을 거절하고, 종료 후 다시 허용한다', async () => {
    const first = createPendingProbe();
    const second = createPendingProbe();

    executeMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const firstRequest = service.inspect('/tmp/first.m4a');
    const secondRequest = service.inspect('/tmp/second.m4a');

    // 두 검사를 종료하지 않았으므로 자리가 없다.
    await expect(service.inspect('/tmp/third.m4a')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    // 거절된 요청이 검사 수를 감소시키지 않는지도 확인한다.
    await expect(service.inspect('/tmp/fourth.m4a')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(executeMock).toHaveBeenCalledTimes(2);

    // 첫 검사가 끝나면 한 자리를 다시 사용할 수 있다.
    first.finish();
    await firstRequest;

    executeMock.mockResolvedValueOnce(output);

    await expect(service.inspect('/tmp/retry.m4a')).resolves.toEqual({
      probe: 'ok',
    });

    expect(executeMock).toHaveBeenCalledTimes(3);

    second.finish();
    await secondRequest;
  });

  it.each([
    {
      name: '파일 검사 실패',
      error: Object.assign(new Error('Invalid media'), { code: 1 }),
      expected: BadRequestException,
    },
    {
      name: '실행 파일 없음',
      error: Object.assign(new Error('Missing binary'), {
        code: 'ENOENT',
      }),
      expected: ServiceUnavailableException,
    },
    {
      name: '시간 초과로 강제 종료됨',
      error: Object.assign(new Error('Killed'), {
        killed: true,
        signal: 'SIGKILL',
      }),
      expected: ServiceUnavailableException,
    },
  ])('$name 이후에도 검사 자리를 반환한다', async ({ error, expected }) => {
    executeMock.mockRejectedValueOnce(error);

    await expect(service.inspect('/tmp/failing.m4a')).rejects.toBeInstanceOf(
      expected,
    );

    executeMock.mockResolvedValue(output);

    // 실패 후에도 두 요청을 동시에 받을 수 있어야 한다.
    await expect(
      Promise.all([
        service.inspect('/tmp/next-first.m4a'),
        service.inspect('/tmp/next-second.m4a'),
      ]),
    ).resolves.toEqual([{ probe: 'ok' }, { probe: 'ok' }]);
  });
});
