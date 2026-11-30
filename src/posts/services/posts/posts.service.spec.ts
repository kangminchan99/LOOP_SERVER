import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { PostAudioAttachmentsRepository } from '../../../upload/repositories/post-audio-attachments.repository';
import { UploadService } from '../../../upload/services/upload/upload.service';
import { OpenAiService } from '../../../ai/services/open-ai/open-ai.service';
import { CacheService } from '../../../cache/cache.service';
import { NotificationQueueService } from '../../../queues/notification-queue/services/notification-queue/notification-queue.service';
import { Post } from '../../entities/post.entity';
import { GetPostsQueryDto } from '../../dto/get-posts-query.dto';
import { PostsService } from './posts.service';

describe('PostsService', () => {
  let service: PostsService;
  const posts = {
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
    createQueryBuilder: jest.fn(),
  };
  const cache = {
    getJson: jest.fn(),
    setJson: jest.fn(),
    deleteByPattern: jest.fn(),
  };
  const queue = { addNewPostNotificationJob: jest.fn() };
  const ai = { summarizePost: jest.fn() };
  const config = { get: jest.fn<unknown, [string]>() };
  const audioRepository = {
    findAttachedByPostId: jest.fn(),
    detachForPostDeletion: jest.fn(),
  };
  const storage = { createPostAudioPlaybackUrl: jest.fn() };
  const manager = { getRepository: () => posts };
  const transactionManager = { getRepository: () => posts };
  const transaction = jest.fn<
    Promise<unknown>,
    [(manager: EntityManager) => Promise<unknown>]
  >();
  // DB 대신 조회 결과를 제공하되, 쿼리 조건과 페이지 계산은 실제 로직을 검증한다.
  const qb = {
    innerJoin: jest.fn(),
    select: jest.fn(),
    addSelect: jest.fn(),
    orderBy: jest.fn(),
    addOrderBy: jest.fn(),
    limit: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    getOne: jest.fn(),
    getRawMany: jest.fn(),
  };
  const createdAt = new Date('2026-09-21T12:00:00.123Z');
  const makeRows = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      postId: String(100 - index),
      title: `게시글 ${index}`,
      authorNickname: 'tester',
      createdAt,
    }));

  beforeEach(async () => {
    jest.resetAllMocks();
    transaction.mockImplementation((work) =>
      work(transactionManager as unknown as EntityManager),
    );
    config.get.mockImplementation((key: string) => {
      if (key === 'EXTERNAL_EFFECTS_ENABLED') return 'true';
      if (key === 'RESTORE_MODE') return 'false';
      return undefined;
    });
    for (const method of [
      qb.innerJoin,
      qb.select,
      qb.addSelect,
      qb.orderBy,
      qb.addOrderBy,
      qb.limit,
      qb.where,
      qb.andWhere,
    ]) {
      method.mockReturnValue(qb);
    }
    posts.createQueryBuilder.mockReturnValue(qb);
    cache.getJson.mockResolvedValue(null);
    queue.addNewPostNotificationJob.mockResolvedValue(undefined);
    const module = await Test.createTestingModule({
      providers: [
        PostsService,
        { provide: getRepositoryToken(Post), useValue: posts },
        { provide: CacheService, useValue: cache },
        { provide: NotificationQueueService, useValue: queue },
        { provide: OpenAiService, useValue: ai },
        { provide: ConfigService, useValue: config },
        { provide: DataSource, useValue: { transaction, manager } },
        { provide: PostAudioAttachmentsRepository, useValue: audioRepository },
        { provide: UploadService, useValue: storage },
      ],
    }).compile();
    service = module.get(PostsService);
  });

  it('없는 게시글 조회는 실패한다', async () => {
    qb.getOne.mockResolvedValue(null);
    await expect(service.findOne(10)).rejects.toThrow(
      '게시글을 찾을 수 없습니다.',
    );
    expect(qb.where).toHaveBeenCalledWith('post.id = :postId', { postId: 10 });
    expect(qb.getOne).toHaveBeenCalledTimes(1);
  });

  it('상세 조회는 QueryBuilder로 조회한 엔티티를 반환한다', async () => {
    const post = Object.assign(new Post(), { id: 10, authorId: 2 });
    qb.getOne.mockResolvedValue(post);

    await expect(service.findOne(10)).resolves.toBe(post);
    expect(qb.andWhere).not.toHaveBeenCalled();
    expect(posts.findOneBy).not.toHaveBeenCalled();
  });

  it('상세에서 조회 권한을 먼저 확인한 뒤 음성 길이만 반환한다', async () => {
    const post = Object.assign(new Post(), { id: 10, authorId: 2 });
    qb.getOne.mockResolvedValue(post);
    audioRepository.findAttachedByPostId.mockResolvedValue({
      durationMs: 5000,
      objectKey: 'post-audio/private.m4a',
    });
    await expect(service.findDetail(10, 42)).resolves.toEqual({
      post,
      audio: { durationMs: 5000 },
    });
    expect(audioRepository.findAttachedByPostId).toHaveBeenCalledWith(
      manager,
      10,
    );
    expect(qb.getOne.mock.invocationCallOrder[0]).toBeLessThan(
      audioRepository.findAttachedByPostId.mock.invocationCallOrder[0],
    );
    expect(cache.getJson).not.toHaveBeenCalled();
    expect(cache.setJson).not.toHaveBeenCalled();
  });

  it('조회할 수 없는 상세에서는 음성 Repository도 호출하지 않는다', async () => {
    qb.getOne.mockResolvedValue(null);
    await expect(service.findDetail(10, 42)).rejects.toThrow(
      '게시글을 찾을 수 없습니다.',
    );
    expect(audioRepository.findAttachedByPostId).not.toHaveBeenCalled();
  });

  it('연결된 음성이 없으면 audio는 null이다', async () => {
    const post = Object.assign(new Post(), { id: 10 });
    qb.getOne.mockResolvedValue(post);
    audioRepository.findAttachedByPostId.mockResolvedValue(null);
    await expect(service.findDetail(10)).resolves.toEqual({
      post,
      audio: null,
    });
  });

  it('연결된 음성의 길이가 누락되면 없는 음성으로 처리하지 않는다', async () => {
    qb.getOne.mockResolvedValue(Object.assign(new Post(), { id: 10 }));
    audioRepository.findAttachedByPostId.mockResolvedValue({
      durationMs: null,
    });
    await expect(service.findDetail(10)).rejects.toThrow(
      '음성 첨부 정보를 확인할 수 없습니다.',
    );
  });

  it('재생 URL은 게시글 권한 → 첨부 조회 → DB 객체 키 서명 순서로 생성한다', async () => {
    qb.getOne.mockResolvedValue(Object.assign(new Post(), { id: 10 }));
    audioRepository.findAttachedByPostId.mockResolvedValue({
      durationMs: 5000,
      objectKey: 'post-audio/from-database.m4a',
    });
    const result = {
      url: 'https://example.invalid/signed',
      expiresAt: '2026-11-29T03:01:00.000Z',
    };
    storage.createPostAudioPlaybackUrl.mockResolvedValue(result);
    await expect(service.findAudioPlayback(10, 42)).resolves.toBe(result);
    expect(storage.createPostAudioPlaybackUrl).toHaveBeenCalledWith(
      'post-audio/from-database.m4a',
    );
    expect(qb.getOne.mock.invocationCallOrder[0]).toBeLessThan(
      audioRepository.findAttachedByPostId.mock.invocationCallOrder[0],
    );
    expect(
      audioRepository.findAttachedByPostId.mock.invocationCallOrder[0],
    ).toBeLessThan(
      storage.createPostAudioPlaybackUrl.mock.invocationCallOrder[0],
    );
    expect(cache.getJson).not.toHaveBeenCalled();
    expect(cache.setJson).not.toHaveBeenCalled();
  });

  it('조회 불가능한 게시글은 첨부 조회와 서명을 시작하지 않는다', async () => {
    qb.getOne.mockResolvedValue(null);
    await expect(service.findAudioPlayback(10, 42)).rejects.toThrow(
      '게시글을 찾을 수 없습니다.',
    );
    expect(audioRepository.findAttachedByPostId).not.toHaveBeenCalled();
    expect(storage.createPostAudioPlaybackUrl).not.toHaveBeenCalled();
  });

  it('재생할 첨부가 없으면 서명 없이 404다', async () => {
    qb.getOne.mockResolvedValue(Object.assign(new Post(), { id: 10 }));
    audioRepository.findAttachedByPostId.mockResolvedValue(null);
    await expect(service.findAudioPlayback(10)).rejects.toThrow(
      '재생할 음성을 찾을 수 없습니다.',
    );
    expect(storage.createPostAudioPlaybackUrl).not.toHaveBeenCalled();
  });

  it('연결 첨부의 검증 정보가 누락되면 서명하지 않는다', async () => {
    qb.getOne.mockResolvedValue(Object.assign(new Post(), { id: 10 }));
    audioRepository.findAttachedByPostId.mockResolvedValue({
      durationMs: null,
    });
    await expect(service.findAudioPlayback(10)).rejects.toThrow(
      '음성 첨부 정보를 확인할 수 없습니다.',
    );
    expect(storage.createPostAudioPlaybackUrl).not.toHaveBeenCalled();
  });

  it('서명 실패는 빈 성공 응답으로 바꾸지 않는다', async () => {
    qb.getOne.mockResolvedValue(Object.assign(new Post(), { id: 10 }));
    audioRepository.findAttachedByPostId.mockResolvedValue({
      durationMs: 5000,
      objectKey: 'post-audio/from-db.m4a',
    });
    const failure = new ServiceUnavailableException(
      '음성 재생 주소를 생성하지 못했습니다.',
    );
    storage.createPostAudioPlaybackUrl.mockRejectedValue(failure);
    await expect(service.findAudioPlayback(10)).rejects.toBe(failure);
  });

  it('로그인 목록은 공용 캐시를 읽거나 개인 조회 결과로 덮어쓰지 않는다', async () => {
    cache.getJson.mockResolvedValue({
      items: ['공용 캐시'],
      hasNext: false,
      nextCursor: null,
    });
    qb.getRawMany.mockResolvedValue(makeRows(1));

    const result = await service.findListItems({ limit: 20 }, 42);

    expect(result.items).toHaveLength(1);
    expect(qb.andWhere).toHaveBeenCalledWith(expect.any(Function), {
      viewerId: 42,
    });
    expect(qb.getRawMany).toHaveBeenCalledTimes(1);
    expect(cache.getJson).not.toHaveBeenCalled();
    expect(cache.setJson).not.toHaveBeenCalled();
  });

  it('캐시가 있으면 DB 쿼리를 실행하지 않는다', async () => {
    const page = { items: [], nextCursor: null, hasNext: false };
    cache.getJson.mockResolvedValue(page);
    await expect(service.findListItems({ limit: 20 })).resolves.toEqual(page);
    expect(cache.getJson).toHaveBeenCalledWith(
      'posts:list:limit:20:cursor:first',
    );
    expect(posts.createQueryBuilder).not.toHaveBeenCalled();
    expect(cache.setJson).not.toHaveBeenCalled();
  });

  it('캐시가 없으면 기본 20개 기준으로 조회하고 결과를 10초간 캐시한다', async () => {
    const rows = makeRows(1);
    qb.getRawMany.mockResolvedValue(rows);

    const result = await service.findListItems(new GetPostsQueryDto());

    expect(posts.createQueryBuilder).toHaveBeenCalledWith('post');
    expect(qb.orderBy).toHaveBeenCalledWith('post.createdAt', 'DESC');
    expect(qb.addOrderBy).toHaveBeenCalledWith('post.id', 'DESC');
    expect(qb.limit).toHaveBeenCalledWith(21);
    expect(qb.where).not.toHaveBeenCalled();
    expect(qb.getRawMany).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      items: [{ ...rows[0], postId: 100 }],
      hasNext: false,
      nextCursor: null,
    });
    expect(cache.setJson).toHaveBeenCalledWith(
      'posts:list:limit:20:cursor:first',
      result,
      10,
    );
  });

  it('21개가 조회되면 20개만 반환하고 20번째 항목으로 커서를 만든다', async () => {
    // 같은 작성 시간이어도 ID를 포함해 다음 페이지 경계를 구분한다.
    const rows = makeRows(21);
    qb.getRawMany.mockResolvedValue(rows);

    const result = await service.findListItems({ limit: 20 });

    expect(qb.limit).toHaveBeenCalledWith(21);
    expect(result.items).toEqual(
      rows.slice(0, 20).map((row) => ({
        ...row,
        postId: Number(row.postId),
      })),
    );
    expect(result.hasNext).toBe(true);
    expect(result.nextCursor).toBe('2026-09-21T12:00:00.123Z_81');
    expect(cache.setJson).toHaveBeenCalledWith(
      'posts:list:limit:20:cursor:first',
      result,
      10,
    );
  });

  it.each([1, 19, 20])('%i개이면 마지막 페이지로 처리한다', async (count) => {
    qb.getRawMany.mockResolvedValue(makeRows(count));

    const result = await service.findListItems({ limit: 20 });

    expect(result.items).toHaveLength(count);
    expect(result.hasNext).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('커서의 시간과 ID로 조회 조건을 만들고 페이지별 캐시 키를 사용한다', async () => {
    const cursor = '2026-09-21T12:00:00.123Z_81';
    qb.getRawMany.mockResolvedValue(
      makeRows(6).map((row, index) => ({ ...row, postId: String(80 - index) })),
    );

    const result = await service.findListItems({ limit: 5, cursor });

    expect(qb.andWhere).toHaveBeenCalledWith(
      '(post.createdAt < :cursorCreatedAt OR (post.createdAt = :cursorCreatedAt AND post.id < :cursorPostId))',
      { cursorCreatedAt: createdAt, cursorPostId: 81 },
    );
    expect(qb.limit).toHaveBeenCalledWith(6);
    expect(result.items).toHaveLength(5);
    expect(result.hasNext).toBe(true);
    expect(result.nextCursor).toBe('2026-09-21T12:00:00.123Z_76');
    expect(cache.getJson).toHaveBeenCalledWith(
      `posts:list:limit:5:cursor:${cursor}`,
    );
    expect(cache.setJson).toHaveBeenCalledWith(
      `posts:list:limit:5:cursor:${cursor}`,
      result,
      10,
    );
  });

  it('조회 결과가 없으면 빈 목록과 마지막 페이지 정보를 캐시한다', async () => {
    qb.getRawMany.mockResolvedValue([]);
    const result = await service.findListItems({ limit: 20 });
    expect(result).toEqual({ items: [], hasNext: false, nextCursor: null });
    expect(cache.setJson).toHaveBeenCalledWith(
      'posts:list:limit:20:cursor:first',
      result,
      10,
    );
  });

  it('DB 조회 실패를 빈 목록으로 숨기거나 캐시하지 않는다', async () => {
    qb.getRawMany.mockRejectedValue(new Error('database unavailable'));
    await expect(service.findListItems({ limit: 20 })).rejects.toThrow(
      'database unavailable',
    );
    expect(cache.setJson).not.toHaveBeenCalled();
  });

  it('작성 후 요약을 저장하고 캐시를 무효화하며 알림 작업을 등록한다', async () => {
    const post = Object.assign(new Post(), {
      id: 10,
      authorId: 1,
      title: '제목',
      content: '본문',
    });
    posts.create.mockReturnValue(post);
    posts.save.mockResolvedValue(post);
    ai.summarizePost.mockResolvedValue('요약');
    const result = await service.create(1, {
      title: ' 제목 ',
      content: ' 본문 ',
    });
    expect(posts.create).toHaveBeenCalledWith({
      title: '제목',
      content: '본문',
      authorId: 1,
      summaryStatus: 'PENDING',
    });
    expect(posts.save).toHaveBeenCalledTimes(2);
    expect(config.get).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
    expect(ai.summarizePost).toHaveBeenCalledWith({
      title: '제목',
      content: '본문',
    });
    expect(result).toMatchObject({
      summary: '요약',
      summaryStatus: 'COMPLETED',
    });
    expect(cache.deleteByPattern).toHaveBeenCalledWith('posts:list:*');
    expect(queue.addNewPostNotificationJob).toHaveBeenCalledWith({
      postId: 10,
      title: '제목',
      authorId: 1,
    });
  });

  it('복원 모드가 아니어도 외부 작업이 꺼져 있으면 게시글을 일부 저장하지 않는다', async () => {
    config.get.mockImplementation((key: string) => {
      if (key === 'EXTERNAL_EFFECTS_ENABLED') return 'false';
      if (key === 'RESTORE_MODE') return 'false';
      return undefined;
    });

    const error: unknown = await service
      .create(1, { title: '제목', content: '본문' })
      .catch((error: unknown) => error);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    if (!(error instanceof ServiceUnavailableException)) {
      throw new Error('Expected a 503 external effects rejection.');
    }
    expect(error.getStatus()).toBe(503);
    expect(error.message).toBe(
      '외부 작업이 비활성화되어 게시글 작성을 처리할 수 없습니다.',
    );
    for (const method of Object.values(posts)) {
      expect(method).not.toHaveBeenCalled();
    }
    for (const method of Object.values(cache)) {
      expect(method).not.toHaveBeenCalled();
    }
    expect(ai.summarizePost).not.toHaveBeenCalled();
    expect(queue.addNewPostNotificationJob).not.toHaveBeenCalled();
  });

  it.each(['TRUE', '', undefined])(
    '잘못된 외부 작업 설정 %s도 DB 접근 전에 거절한다',
    async (externalEffectsEnabled) => {
      config.get.mockImplementation((key: string) => {
        if (key === 'EXTERNAL_EFFECTS_ENABLED') return externalEffectsEnabled;
        if (key === 'RESTORE_MODE') return 'false';
        return undefined;
      });

      await expect(
        service.create(1, { title: '제목', content: '본문' }),
      ).rejects.toThrow(
        'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.',
      );
      expect(posts.create).not.toHaveBeenCalled();
      expect(posts.save).not.toHaveBeenCalled();
      expect(ai.summarizePost).not.toHaveBeenCalled();
      expect(queue.addNewPostNotificationJob).not.toHaveBeenCalled();
      expect(cache.deleteByPattern).not.toHaveBeenCalled();
    },
  );

  it.each([
    { length: 20, status: 'SKIPPED', error: null },
    { length: 120, status: 'FAILED', error: 'AI_SUMMARY_FAILED' },
  ])(
    '외부 작업이 켜져 있고 요약 결과가 없으면 기존 $status 처리를 유지한다',
    async ({ length, status, error }) => {
      const post = Object.assign(new Post(), {
        id: 10,
        authorId: 1,
        title: '제목',
        content: '가'.repeat(length),
      });
      posts.create.mockReturnValue(post);
      posts.save.mockResolvedValue(post);
      ai.summarizePost.mockResolvedValue(null);

      const result = await service.create(1, {
        title: post.title,
        content: post.content,
      });

      expect(posts.save).toHaveBeenCalledTimes(2);
      expect(ai.summarizePost).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        summary: null,
        summaryStatus: status,
        summaryError: error,
        summaryGeneratedAt: null,
      });
      expect(cache.deleteByPattern).toHaveBeenCalledWith('posts:list:*');
      expect(queue.addNewPostNotificationJob).toHaveBeenCalledWith({
        postId: 10,
        title: '제목',
        authorId: 1,
      });
    },
  );

  it('다른 작성자의 게시글은 삭제하지 않고 캐시도 유지한다', async () => {
    posts.findOne.mockResolvedValue(
      Object.assign(new Post(), { id: 10, authorId: 2 }),
    );
    await expect(service.remove(1, 10)).rejects.toThrow(
      '본인의 게시글만 삭제할 수 있습니다.',
    );
    expect(posts.delete).not.toHaveBeenCalled();
    expect(audioRepository.detachForPostDeletion).not.toHaveBeenCalled();
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });

  it('없는 게시글 삭제는 음성이나 캐시를 변경하지 않는다', async () => {
    posts.findOne.mockResolvedValue(null);
    await expect(service.remove(1, 10)).rejects.toThrow(
      '게시글을 찾을 수 없습니다.',
    );
    expect(audioRepository.detachForPostDeletion).not.toHaveBeenCalled();
    expect(posts.delete).not.toHaveBeenCalled();
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });

  it.each([0, 1])(
    '음성 분리 %i건이어도 내 게시글을 삭제한다',
    async (count) => {
      const post = Object.assign(new Post(), { id: 10, authorId: 1 });
      posts.findOne.mockResolvedValue(post);
      audioRepository.detachForPostDeletion.mockResolvedValue(count);
      posts.delete.mockResolvedValue({ affected: 1 });

      await expect(service.remove(1, 10)).resolves.toBe(post);
      expect(posts.findOne).toHaveBeenCalledWith({
        where: { id: 10 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(audioRepository.detachForPostDeletion).toHaveBeenCalledWith(
        transactionManager,
        10,
      );
      expect(
        audioRepository.detachForPostDeletion.mock.invocationCallOrder[0],
      ).toBeLessThan(posts.delete.mock.invocationCallOrder[0]);
      expect(posts.delete.mock.invocationCallOrder[0]).toBeLessThan(
        cache.deleteByPattern.mock.invocationCallOrder[0],
      );
      expect(cache.deleteByPattern).toHaveBeenCalledWith('posts:list:*');
    },
  );

  it('음성 분리에 실패하면 게시글 삭제와 캐시 무효화를 실행하지 않는다', async () => {
    posts.findOne.mockResolvedValue(
      Object.assign(new Post(), { id: 10, authorId: 1 }),
    );
    audioRepository.detachForPostDeletion.mockRejectedValue(
      new Error('detach failed'),
    );
    await expect(service.remove(1, 10)).rejects.toThrow('detach failed');
    expect(posts.delete).not.toHaveBeenCalled();
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });

  it('삭제 행이 없으면 실패하고 캐시를 무효화하지 않는다', async () => {
    posts.findOne.mockResolvedValue(
      Object.assign(new Post(), { id: 10, authorId: 1 }),
    );
    posts.delete.mockResolvedValue({ affected: 0 });
    await expect(service.remove(1, 10)).rejects.toThrow(
      '게시글을 찾을 수 없습니다.',
    );
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  });
});
