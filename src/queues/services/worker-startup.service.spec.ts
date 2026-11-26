import { BullRegistrar } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { WorkerStartupService } from './worker-startup.service';

describe('Worker 시작 제어', () => {
  const get = jest.fn<unknown, [string]>();
  const register = jest.fn<void, []>();
  const warn = jest.fn<void, [unknown, ...unknown[]]>();
  let module: TestingModule;
  let service: WorkerStartupService;

  beforeEach(async () => {
    get.mockReset().mockReturnValue('true');
    register.mockReset();
    warn.mockReset();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(warn);

    // 실제 BullModule, Redis, DB 없이 Nest의 생명주기만 검증한다.
    module = await Test.createTestingModule({
      providers: [
        WorkerStartupService,
        { provide: ConfigService, useValue: { get } },
        { provide: BullRegistrar, useValue: { register } },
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
    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('true이면 Nest 초기화 시 한 번 등록하고 재초기화해도 중복 등록하지 않는다', async () => {
    await module.init();
    await module.init();

    expect(get).toHaveBeenCalledWith('WORKERS_ENABLED');
    expect(get).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('false이면 Nest 초기화 시 경고를 남기고 Worker를 등록하지 않는다', async () => {
    get.mockReturnValue('false');

    await module.init();
    await module.init();

    expect(get).toHaveBeenCalledWith('WORKERS_ENABLED');
    expect(get).toHaveBeenCalledTimes(1);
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
  ])('누락되거나 잘못된 설정 $value는 등록 전에 실패한다', ({ value }) => {
    get.mockReturnValue(value);

    expect(() => service.onApplicationBootstrap()).toThrow(
      'WORKERS_ENABLED는 true 또는 false로 설정해야 합니다.',
    );
    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('설정 조회 실패를 숨기지 않고 Worker를 등록하지 않는다', () => {
    const failure = new Error('설정 조회 실패');
    get.mockImplementation(() => {
      throw failure;
    });

    expect(() => service.onApplicationBootstrap()).toThrow(failure);
    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('Worker 등록 실패를 숨기지 않는다', () => {
    const failure = new Error('Worker 등록 실패');
    register.mockImplementation(() => {
      throw failure;
    });

    expect(() => service.onApplicationBootstrap()).toThrow(failure);
    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
