import { BullRegistrar, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { PostAudioCleanupQueueService } from '../post-audio-cleanup-queue/services/post-audio-cleanup-queue.service';
import { WorkerStartupService } from './worker-startup.service';

describe('Worker 시작 제어', () => {
  const get = jest.fn<unknown, [string]>();
  const register = jest.fn<void, []>();
  const getProviders = jest.fn<{ instance: unknown }[], []>();
  const registerScheduler = jest.fn<Promise<void>, []>();
  const warn = jest.fn<void, [unknown, ...unknown[]]>();
  let settings: Record<string, unknown>;
  let module: TestingModule;
  let service: WorkerStartupService;

  beforeEach(async () => {
    settings = {
      RESTORE_MODE: 'false',
      WORKERS_ENABLED: 'true',
      EXTERNAL_EFFECTS_ENABLED: 'true',
    };
    get.mockReset().mockImplementation((key) => settings[key]);
    registerScheduler.mockReset().mockResolvedValue(undefined);
    register.mockReset();
    getProviders.mockReset().mockReturnValue([]);
    warn.mockReset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(warn);

    // 실제 BullModule, Redis, DB 없이 Nest의 생명주기만 검증한다.
    module = await Test.createTestingModule({
      providers: [
        WorkerStartupService,
        { provide: ConfigService, useValue: { get } },
        { provide: BullRegistrar, useValue: { register } },
        { provide: DiscoveryService, useValue: { getProviders } },
        {
          provide: PostAudioCleanupQueueService,
          useValue: { registerScheduler },
        },
      ],
    }).compile();
    service = module.get(WorkerStartupService);
  });

  afterEach(async () => {
    await module.close();
    jest.restoreAllMocks();
  });

  it('모듈을 생성한 것만으로는 설정을 읽거나 Worker를 등록하지 않는다', () => {
    expect(service).toBeDefined();
    expect(get).not.toHaveBeenCalled();
    expect(registerScheduler).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('true이면 Nest 초기화 시 한 번 등록하고 재초기화해도 중복 등록하지 않는다', async () => {
    await module.init();
    await module.init();

    expect(get).toHaveBeenCalledWith('WORKERS_ENABLED');
    expect(get).toHaveBeenCalledTimes(3);
    expect(registerScheduler).toHaveBeenCalledTimes(1);
    expect(registerScheduler.mock.invocationCallOrder[0]).toBeLessThan(
      register.mock.invocationCallOrder[0],
    );
    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('false이면 Nest 초기화 시 경고를 남기고 Worker를 등록하지 않는다', async () => {
    settings.WORKERS_ENABLED = 'false';

    await module.init();
    await module.init();

    expect(get).toHaveBeenCalledWith('WORKERS_ENABLED');
    expect(get).toHaveBeenCalledTimes(2);
    expect(registerScheduler).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      '이 프로세스의 BullMQ Worker 실행을 비활성화했습니다.',
    );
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
    '누락되거나 잘못된 설정 $value는 등록 전에 실패한다',
    async ({ value }) => {
      settings.WORKERS_ENABLED = value;

      await expect(service.onApplicationBootstrap()).rejects.toThrow(
        'WORKERS_ENABLED는 true 또는 false로 설정해야 합니다.',
      );
      expect(register).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('설정 조회 실패를 숨기지 않고 Worker를 등록하지 않는다', async () => {
    const failure = new Error('설정 조회 실패');
    get.mockImplementation(() => {
      throw failure;
    });

    await expect(service.onApplicationBootstrap()).rejects.toBe(failure);
    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('Worker 등록 실패를 숨기지 않는다', async () => {
    const failure = new Error('Worker 등록 실패');
    register.mockImplementation(() => {
      throw failure;
    });

    await expect(service.onApplicationBootstrap()).rejects.toBe(failure);
    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['true', 'false'])(
    '복원 모드에서는 Worker 설정 %s와 관계없이 시작하지 않는다',
    async (workers) => {
      settings.RESTORE_MODE = 'true';
      settings.WORKERS_ENABLED = workers;
      settings.EXTERNAL_EFFECTS_ENABLED = 'false';
      await module.init();
      expect(registerScheduler).not.toHaveBeenCalled();
      expect(register).not.toHaveBeenCalled();
    },
  );

  it('외부 작업 비활성화 시 스케줄만 건너뛰고 Worker 등록은 유지한다', async () => {
    settings.EXTERNAL_EFFECTS_ENABLED = 'false';
    await module.init();
    expect(registerScheduler).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      '외부 작업 비활성화로 음성 정리 스케줄 등록을 건너뜁니다.',
    );
  });

  it('does not look up or create Workers when they were not started', async () => {
    settings.WORKERS_ENABLED = 'false';
    await module.init();
    await service.closeWorkers();

    expect(getProviders).not.toHaveBeenCalled();
  });

  it('waits for registered Worker close without forcing or pausing the queue', async () => {
    const close = jest.fn<Promise<void>, []>().mockResolvedValue(undefined);
    class TestProcessor extends WorkerHost {
      override process(): Promise<unknown> {
        return Promise.resolve();
      }
    }
    const processor = new TestProcessor();
    Object.defineProperty(processor, 'worker', { value: { close } });
    getProviders.mockReturnValue([
      { instance: undefined },
      { instance: processor },
    ]);
    await module.init();

    await service.closeWorkers();

    expect(close).toHaveBeenCalledWith();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('스케줄 등록이 완료될 때까지 Worker를 시작하지 않는다', async () => {
    let release!: () => void;
    registerScheduler.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const starting = service.onApplicationBootstrap();
    try {
      expect(registerScheduler).toHaveBeenCalledTimes(1);
      expect(register).not.toHaveBeenCalled();
    } finally {
      release();
      await starting;
    }
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('스케줄 등록 실패 시 Worker를 시작하지 않는다', async () => {
    const failure = new Error('스케줄 등록 실패');
    registerScheduler.mockRejectedValueOnce(failure);
    await expect(service.onApplicationBootstrap()).rejects.toBe(failure);
    expect(register).not.toHaveBeenCalled();
  });

  it.each<{ value: unknown }>([
    { value: undefined },
    { value: null },
    { value: '' },
    { value: 'TRUE' },
    { value: 'false ' },
    { value: true },
    { value: false },
  ])('잘못된 외부 작업 설정 $value는 시작 전에 실패한다', async ({ value }) => {
    settings.EXTERNAL_EFFECTS_ENABLED = value;
    await expect(service.onApplicationBootstrap()).rejects.toThrow(
      'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.',
    );
    expect(registerScheduler).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it('잘못된 복원 모드는 시작 전에 실패한다', async () => {
    settings.RESTORE_MODE = 'TRUE';
    await expect(service.onApplicationBootstrap()).rejects.toThrow(
      'RESTORE_MODE는 true 또는 false로 설정해야 합니다.',
    );
    expect(registerScheduler).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });
});
