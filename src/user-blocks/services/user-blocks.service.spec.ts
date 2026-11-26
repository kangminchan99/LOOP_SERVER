import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { UserBlock } from '../entities/user-block.entity';
import { UserBlocksRepository } from '../repositories/user-blocks-repository';
import { UserBlocksService } from './user-blocks.service';

describe('UserBlocksService 복원 조회', () => {
  function create(restoreMode: unknown) {
    const manager = {
      query: jest
        .fn<Promise<unknown>, [string, string[]]>()
        .mockResolvedValue([]),
    } as unknown as EntityManager;
    const transaction = jest.fn(
      (
        _isolation: string,
        work: (manager: EntityManager) => Promise<unknown>,
      ) => work(manager),
    );
    const block = Object.assign(new UserBlock(), {
      id: 3,
      blockerId: 1,
      blockedUserId: 2,
      createdAt: new Date('2026-11-26T01:00:00.000Z'),
    });
    const repository = {
      findUserForKeyShare: jest
        .fn<
          Promise<Pick<User, 'id'> | null>,
          [EntityManager, number, boolean?]
        >()
        .mockResolvedValue({ id: 1 }),
      findPage: jest
        .fn<
          Promise<UserBlock[]>,
          Parameters<UserBlocksRepository['findPage']>
        >()
        .mockResolvedValue([]),
      lockPair: jest
        .fn<Promise<void>, Parameters<UserBlocksRepository['lockPair']>>()
        .mockResolvedValue(undefined),
      insertIfAbsent: jest
        .fn<Promise<void>, Parameters<UserBlocksRepository['insertIfAbsent']>>()
        .mockResolvedValue(undefined),
      findByPair: jest
        .fn<
          Promise<UserBlock | null>,
          Parameters<UserBlocksRepository['findByPair']>
        >()
        .mockResolvedValue(block),
      deleteByPair: jest
        .fn<Promise<void>, Parameters<UserBlocksRepository['deleteByPair']>>()
        .mockResolvedValue(undefined),
    };
    const config = new ConfigService();
    jest.spyOn(config, 'get').mockImplementation(() => restoreMode);
    const service = new UserBlocksService(
      { transaction } as unknown as DataSource,
      repository,
      config,
    );
    return { service, manager, repository, transaction };
  }

  afterEach(() => jest.restoreAllMocks());

  it.each([
    { mode: 'true', readOnly: true },
    { mode: 'false', readOnly: false },
    { mode: undefined, readOnly: false },
  ])(
    '복원 설정 $mode에 맞게 조회 잠금 여부를 전달한다',
    async ({ mode, readOnly }) => {
      const { service, manager, repository, transaction } = create(mode);

      await expect(service.findMyBlocks(1, { limit: 20 })).resolves.toEqual({
        items: [],
        hasNext: false,
        nextCursor: null,
      });

      expect(transaction).toHaveBeenCalledWith(
        'READ COMMITTED',
        expect.any(Function),
      );
      expect(repository.findUserForKeyShare).toHaveBeenCalledWith(
        manager,
        1,
        readOnly,
      );
      expect(repository.findPage).toHaveBeenCalledWith(
        manager,
        1,
        20,
        undefined,
      );
      expect(repository.lockPair).not.toHaveBeenCalled();
      expect(repository.insertIfAbsent).not.toHaveBeenCalled();
      expect(repository.deleteByPair).not.toHaveBeenCalled();
    },
  );

  it('복원 조회에서도 삭제된 계정은 목록을 반환하지 않는다', async () => {
    const { service, repository } = create('true');
    repository.findUserForKeyShare.mockResolvedValue(null);

    await expect(service.findMyBlocks(1, { limit: 20 })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(repository.findPage).not.toHaveBeenCalled();
  });

  it('복원 설정이어도 차단 변경의 사용자 잠금을 약화하지 않는다', async () => {
    const { service, manager, repository } = create('true');

    await expect(service.block(1, 2)).resolves.toEqual({
      blockedUserId: 2,
      blockedAt: '2026-11-26T01:00:00.000Z',
    });

    expect(repository.lockPair).toHaveBeenCalledWith(manager, 1, 2);
    expect(repository.findUserForKeyShare).toHaveBeenNthCalledWith(
      1,
      manager,
      1,
    );
    expect(repository.findUserForKeyShare).toHaveBeenNthCalledWith(
      2,
      manager,
      2,
    );
    expect(repository.insertIfAbsent).toHaveBeenCalledWith(manager, 1, 2);
  });

  it('복원 설정이어도 해제 변경의 사용자 잠금을 약화하지 않는다', async () => {
    const { service, manager, repository } = create('true');

    await expect(service.unblock(1, 2)).resolves.toBeUndefined();

    expect(repository.lockPair).toHaveBeenCalledWith(manager, 1, 2);
    expect(repository.findUserForKeyShare).toHaveBeenCalledWith(manager, 1);
    expect(repository.deleteByPair).toHaveBeenCalledWith(manager, 1, 2);
  });
});

describe('UserBlocksRepository 복원 조회 잠금', () => {
  it.each([{ readOnly: undefined }, { readOnly: false }, { readOnly: true }])(
    '읽기 전용 $readOnly일 때만 행 잠금을 생략한다',
    async ({ readOnly }) => {
      const findOne = jest
        .fn<Promise<Pick<User, 'id'>>, [unknown, unknown]>()
        .mockResolvedValue({ id: 1 });
      const manager = { findOne } as unknown as EntityManager;
      const repository = new UserBlocksRepository();

      await expect(
        repository.findUserForKeyShare(manager, 1, readOnly),
      ).resolves.toEqual({ id: 1 });

      expect(findOne).toHaveBeenCalledWith(User, {
        where: { id: 1 },
        select: { id: true },
        ...(readOnly ? {} : { lock: { mode: 'for_key_share' } }),
      });
    },
  );
});
