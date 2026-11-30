import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { CacheService } from '../../cache/cache.service';
import { Post } from '../../posts/entities/post.entity';
import { PostAudioAttachmentsRepository } from '../../upload/repositories/post-audio-attachments.repository';
import { User } from '../../users/entities/user.entity';
import { AdminPostsService } from './admin-posts.service';

describe('AdminPostsService 음성 첨부 삭제', () => {
  let service: AdminPostsService;
  // 일반 Repository와 트랜잭션 Repository를 분리해 잘못된 연결 사용을 검출한다.
  const globalPosts = { delete: jest.fn() };
  const posts = { findOne: jest.fn(), delete: jest.fn() };
  const manager = { getRepository: jest.fn() };
  const audio = { detachForPostDeletion: jest.fn() };
  const cache = { deleteByPattern: jest.fn() };
  const transaction = jest.fn<
    Promise<unknown>,
    [(manager: EntityManager) => Promise<unknown>]
  >();

  beforeEach(async () => {
    jest.resetAllMocks();
    manager.getRepository.mockReturnValue(posts);
    transaction.mockImplementation((work) =>
      work(manager as unknown as EntityManager),
    );
    posts.findOne.mockResolvedValue(
      Object.assign(new Post(), { id: 10, authorId: 2 }),
    );
    posts.delete.mockResolvedValue({ affected: 1 });
    audio.detachForPostDeletion.mockResolvedValue(1);
    const module = await Test.createTestingModule({
      providers: [
        AdminPostsService,
        { provide: getRepositoryToken(Post), useValue: globalPosts },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: DataSource, useValue: { transaction } },
        { provide: PostAudioAttachmentsRepository, useValue: audio },
        { provide: CacheService, useValue: cache },
      ],
    }).compile();
    service = module.get(AdminPostsService);
  });

  it.each([0, 1])(
    '음성 분리 %i건이어도 관리자 삭제를 처리한다',
    async (count) => {
      audio.detachForPostDeletion.mockResolvedValue(count);
      await expect(service.remove(10)).resolves.toBeUndefined();
      expect(manager.getRepository).toHaveBeenCalledWith(Post);
      expect(posts.findOne).toHaveBeenCalledWith({
        where: { id: 10 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(audio.detachForPostDeletion).toHaveBeenCalledWith(manager, 10);
      expect(
        audio.detachForPostDeletion.mock.invocationCallOrder[0],
      ).toBeLessThan(posts.delete.mock.invocationCallOrder[0]);
      expect(posts.delete).toHaveBeenCalledWith(10);
      expect(globalPosts.delete).not.toHaveBeenCalled();
      expect(posts.delete.mock.invocationCallOrder[0]).toBeLessThan(
        cache.deleteByPattern.mock.invocationCallOrder[0],
      );
      expect(cache.deleteByPattern).toHaveBeenCalledWith('posts:list:*');
    },
  );

  it('없는 게시글이면 음성이나 캐시를 변경하지 않는다', async () => {
    posts.findOne.mockResolvedValue(null);
    await expect(service.remove(10)).rejects.toThrow(
      '게시글을 찾을 수 없습니다.',
    );
    expect(audio.detachForPostDeletion).not.toHaveBeenCalled();
    expect(posts.delete).not.toHaveBeenCalled();
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });

  it('음성 분리에 실패하면 삭제와 캐시 무효화를 실행하지 않는다', async () => {
    audio.detachForPostDeletion.mockRejectedValue(new Error('detach failed'));
    await expect(service.remove(10)).rejects.toThrow('detach failed');
    expect(posts.delete).not.toHaveBeenCalled();
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });

  it.each([0, undefined])(
    '삭제 결과 %s이면 커밋 후 처리를 실행하지 않는다',
    async (affected) => {
      posts.delete.mockResolvedValue({ affected });
      await expect(service.remove(10)).rejects.toThrow(
        '게시글을 찾을 수 없습니다.',
      );
      expect(cache.deleteByPattern).not.toHaveBeenCalled();
    },
  );

  it('트랜잭션 실패를 전달하고 캐시 무효화를 생략한다', async () => {
    transaction.mockRejectedValue(new Error('commit failed'));
    await expect(service.remove(10)).rejects.toThrow('commit failed');
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });
});
