import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { CouponEventsRepository } from '../repositories/coupon-events.repository';
import { CouponTransactionsService } from './coupon-transactions.service';

describe('CouponTransactionsService 재시도 정책', () => {
  const create = (restoreMode: unknown = undefined) => {
    const transaction = jest.fn();
    const events = {
      findUserForKeyShare: jest.fn().mockResolvedValue({ id: 1 }),
    };
    const service = new CouponTransactionsService(
      { transaction } as unknown as DataSource,
      events as unknown as CouponEventsRepository,
      {
        get: jest.fn().mockReturnValue(restoreMode),
      } as unknown as ConfigService,
    );
    return { service, transaction, events };
  };

  it.each(['40P01', '40001'])('%s는 최대 세 번만 시도한다', async (code) => {
    const { service, transaction } = create();
    transaction.mockRejectedValue({ code });
    await expect(
      service.run(1, () => Promise.resolve(1)),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('재시도에서 성공하면 그 결과를 반환한다', async () => {
    const { service, transaction } = create();
    transaction
      .mockRejectedValueOnce({ code: '40P01' })
      .mockResolvedValueOnce('ok');
    await expect(service.run(1, () => Promise.resolve('ok'))).resolves.toBe(
      'ok',
    );
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it.each(['55P03', '57014', 'ECONNRESET', 'ECONNREFUSED', '53300'])(
    '%s는 503으로 반환하되 자동 재시도하지 않는다',
    async (code) => {
      const { service, transaction } = create();
      transaction.mockRejectedValue({ code });
      await expect(
        service.run(1, () => Promise.resolve(1)),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(transaction).toHaveBeenCalledTimes(1);
    },
  );

  it('풀 획득 시간 초과는 503이며 자동 재시도하지 않는다', async () => {
    const { service, transaction } = create();
    transaction.mockRejectedValue(
      new Error('timeout exceeded when trying to connect'),
    );
    await expect(
      service.run(1, () => Promise.resolve(1)),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('그 밖의 오류는 감추거나 성공 처리하지 않는다', async () => {
    const { service, transaction } = create();
    const error = { code: '23505', constraint: 'other_unique' };
    transaction.mockRejectedValue(error);
    await expect(service.run(1, () => Promise.resolve(1))).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('트랜잭션 manager를 사용하고 계정 확인 뒤에 업무를 실행한다', async () => {
    const { service, transaction, events } = create();
    const manager = {
      query: jest.fn().mockResolvedValue([]),
    } as unknown as EntityManager;
    transaction.mockImplementation(
      async (
        _level: string,
        callback: (manager: EntityManager) => Promise<string>,
      ) => callback(manager),
    );
    const work = jest.fn().mockResolvedValue('ok');
    await expect(service.run(1, work)).resolves.toBe('ok');
    expect(events.findUserForKeyShare).toHaveBeenCalledWith(manager, 1, false);
    expect(work).toHaveBeenCalledWith(manager);
  });

  it.each([
    { mode: undefined, readOnly: false },
    { mode: 'false', readOnly: false },
    { mode: 'true', readOnly: true },
  ])(
    '복원 설정 $mode에서 계정 조회 잠금 생략은 $readOnly다',
    async ({ mode, readOnly }) => {
      const { service, transaction, events } = create(mode);
      const manager = {
        query: jest.fn().mockResolvedValue([]),
      } as unknown as EntityManager;
      transaction.mockImplementation(
        (
          _level: string,
          callback: (manager: EntityManager) => Promise<string>,
        ) => callback(manager),
      );
      const work = jest.fn().mockResolvedValue('조회 결과');

      await expect(service.run(1, work)).resolves.toBe('조회 결과');

      expect(events.findUserForKeyShare).toHaveBeenCalledWith(
        manager,
        1,
        readOnly,
      );
      expect(work).toHaveBeenCalledWith(manager);
    },
  );

  it('복원 조회에서도 존재하지 않는 계정은 거절한다', async () => {
    const { service, transaction, events } = create('true');
    events.findUserForKeyShare.mockResolvedValue(null);
    const manager = {
      query: jest.fn().mockResolvedValue([]),
    } as unknown as EntityManager;
    transaction.mockImplementation(
      (_level: string, callback: (manager: EntityManager) => Promise<string>) =>
        callback(manager),
    );
    const work = jest.fn().mockResolvedValue('조회 결과');

    await expect(service.run(1, work)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(work).not.toHaveBeenCalled();
  });

  it('잘못된 복원 설정을 일반 모드로 묵인하지 않는다', async () => {
    const { service, transaction } = create('TRUE');

    await expect(
      service.run(1, () => Promise.resolve('조회 결과')),
    ).rejects.toThrow('RESTORE_MODE는 true 또는 false로 설정해야 합니다.');

    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('CouponEventsRepository 계정 조회 잠금', () => {
  it.each([undefined, false])(
    '일반 조회 readOnly=%s는 키 공유 잠금을 유지한다',
    async (readOnly) => {
      const findOne = jest.fn().mockResolvedValue({ id: 1 });
      const manager = { findOne } as unknown as EntityManager;
      const repository = new CouponEventsRepository();

      await repository.findUserForKeyShare(manager, 1, readOnly);

      expect(findOne).toHaveBeenCalledWith(User, {
        where: { id: 1 },
        select: { id: true },
        lock: { mode: 'for_key_share' },
      });
    },
  );

  it('복원 읽기 전용 조회만 FOR KEY SHARE 없이 계정을 확인한다', async () => {
    const findOne = jest.fn().mockResolvedValue({ id: 1 });
    const manager = { findOne } as unknown as EntityManager;
    const repository = new CouponEventsRepository();

    await expect(
      repository.findUserForKeyShare(manager, 1, true),
    ).resolves.toEqual({ id: 1 });

    expect(findOne).toHaveBeenCalledWith(User, {
      where: { id: 1 },
      select: { id: true },
    });
  });
});
