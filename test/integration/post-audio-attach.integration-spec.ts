import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { OpenAiService } from '../../src/ai/services/open-ai/open-ai.service';
import { CacheService } from '../../src/cache/cache.service';
import { CreateUsersForCouponTests1790654898020 } from '../../src/database/migrations/1790654898020-CreateUsersForCouponTests';
import { CreatePostsForAudioTests1795405210519 } from '../../src/database/migrations/1795405210519-CreatePostsForAudioTests';
import { CreatePostAudioAttachments1795405569191 } from '../../src/database/migrations/1795405569191-CreatePostAudioAttachments';
import { AddPostAudioCleanupRetry1795578745697 } from '../../src/database/migrations/1795578745697-AddPostAudioCleanupRetry';
import { Post } from '../../src/posts/entities/post.entity';
import { PostsService } from '../../src/posts/services/posts/posts.service';
import { NotificationQueueService } from '../../src/queues/notification-queue/services/notification-queue/notification-queue.service';
import { PostAudioAttachment } from '../../src/upload/entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from '../../src/upload/repositories/post-audio-attachments.repository';
import { PostAudioAttachmentStatus as Status } from '../../src/upload/types/post-audio-attachment-status';
import { User } from '../../src/users/entities/user.entity';
import { UploadService } from '../../src/upload/services/upload/upload.service';

// .env/AppModule 없이 테스트 DB의 실행별 스키마만 사용한다. AI·캐시·큐는 모의 구현이다.
const schema = `audio_attach_it_${randomUUID().replaceAll('-', '')}`;
describe('게시글 음성 연결 트랜잭션 + PostgreSQL', () => {
  let source: DataSource;
  let module: TestingModule | undefined;
  let schemaCreated = false;
  let service: PostsService;
  let posts: Repository<Post>;
  let attachments: Repository<PostAudioAttachment>;
  let ownerId: number;
  let otherId: number;
  let futureAt: Date;
  let expiredAt: Date;
  const repository = new PostAudioAttachmentsRepository();
  const ai = { summarizePost: jest.fn<Promise<string | null>, [unknown]>() };
  const queue = {
    addNewPostNotificationJob: jest.fn<Promise<void>, [unknown]>(),
  };
  const cache = { deleteByPattern: jest.fn<Promise<void>, [string]>() };
  const body = { title: '테스트 음성 글', content: '테스트 본문' };

  beforeAll(async () => {
    expect(process.env.NODE_ENV).toBe('test');
    source = new DataSource({
      type: 'postgres',
      host: '127.0.0.1',
      port: 55432,
      username: 'loop_test',
      password: 'loop_test_only',
      database: 'loop_integration_test',
      schema,
      entities: [User, Post, PostAudioAttachment],
      migrations: [
        CreateUsersForCouponTests1790654898020,
        CreatePostsForAudioTests1795405210519,
        CreatePostAudioAttachments1795405569191,
        AddPostAudioCleanupRetry1795578745697,
      ],
      migrationsTableName: 'audio_attach_migrations',
      synchronize: false,
      dropSchema: false,
      migrationsRun: false,
      installExtensions: false,
      extra: {
        max: 10,
        connectionTimeoutMillis: 3000,
        options: `-c search_path=${schema},public -c lock_timeout=3000 -c statement_timeout=8000`,
      },
    });
    await source.initialize();
    expect(
      await source.query<unknown>(
        'SELECT current_database() AS database, current_user AS username',
      ),
    ).toEqual([{ database: 'loop_integration_test', username: 'loop_test' }]);
    await source.query(
      'CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public',
    );
    await source.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await source.runMigrations({ transaction: 'all' });
    posts = source.getRepository(Post);
    attachments = source.getRepository(PostAudioAttachment);
    module = await Test.createTestingModule({
      providers: [
        PostsService,
        { provide: getRepositoryToken(Post), useValue: posts },
        { provide: DataSource, useValue: source },
        { provide: PostAudioAttachmentsRepository, useValue: repository },
        { provide: UploadService, useValue: {} },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            RESTORE_MODE: 'false',
            EXTERNAL_EFFECTS_ENABLED: 'true',
          }),
        },
        { provide: OpenAiService, useValue: ai },
        { provide: CacheService, useValue: cache },
        { provide: NotificationQueueService, useValue: queue },
      ],
    }).compile();
    service = module.get(PostsService);
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    ai.summarizePost.mockResolvedValue(null);
    queue.addNewPostNotificationJob.mockResolvedValue(undefined);
    cache.deleteByPattern.mockResolvedValue(undefined);
    await attachments.createQueryBuilder().delete().execute();
    await posts.createQueryBuilder().delete().execute();
    await source.getRepository(User).createQueryBuilder().delete().execute();
    ownerId = (
      await source.getRepository(User).save({ nickname: '첨부 작성자' })
    ).id;
    otherId = (
      await source.getRepository(User).save({ nickname: '다른 사용자' })
    ).id;
    const [clock] = await source.query<{ now: Date }[]>(
      'SELECT clock_timestamp() AS now',
    );
    futureAt = new Date(clock.now.getTime() + 3600000);
    expiredAt = new Date(clock.now.getTime() - 3600000);
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    try {
      await module?.close();
    } finally {
      if (source?.isInitialized) {
        try {
          if (schemaCreated)
            await source.query(`DROP SCHEMA "${schema}" CASCADE`);
        } finally {
          await source.destroy();
        }
      }
    }
  });

  function fixture(overrides: Partial<PostAudioAttachment> = {}) {
    return attachments.save(
      attachments.create({
        ownerId,
        objectKey: `post-audio/${randomUUID()}.m4a`,
        status: Status.READY,
        postId: null,
        durationMs: 1000,
        sizeBytes: 100,
        expiresAt: futureAt,
        ...overrides,
      }),
    );
  }
  function expectNoEffects(): void {
    expect(ai.summarizePost).not.toHaveBeenCalled();
    expect(queue.addNewPostNotificationJob).not.toHaveBeenCalled();
    expect(cache.deleteByPattern).not.toHaveBeenCalled();
  }

  it('기존 음성 없는 글쓰기와 요약·알림 동작을 유지한다', async () => {
    const post = await service.create(ownerId, body);
    expect(await posts.count()).toBe(1);
    expect(await attachments.count()).toBe(0);
    expect(post.summaryStatus).toBe('SKIPPED');
    expect(ai.summarizePost).toHaveBeenCalledTimes(1);
    expect(queue.addNewPostNotificationJob).toHaveBeenCalledTimes(1);
  });

  it('게시글과 내 READY 첨부를 연결하고 정리 대상에서 제외한다', async () => {
    const attachment = await fixture();
    const post = await service.create(ownerId, {
      ...body,
      audioAttachmentId: attachment.id,
    });
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.ATTACHED, postId: post.id });
    await attachments.update(attachment.id, { expiresAt: expiredAt });
    expect(await repository.findExpiredUnattached(source.manager)).toEqual([]);
    expect(
      await repository.markExpiredForDeletion(source.manager, attachment.id),
    ).toBe(false);
  });

  it('남의 첨부를 연결하지 않고 게시글도 생성하지 않는다', async () => {
    const attachment = await fixture({ ownerId: otherId });
    await expect(
      service.create(ownerId, { ...body, audioAttachmentId: attachment.id }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await posts.count()).toBe(0);
    expect(
      (await attachments.findOneByOrFail({ id: attachment.id })).status,
    ).toBe(Status.READY);
    expectNoEffects();
  });

  it('AI 호출 전에 게시글과 첨부 연결이 다른 DB 연결에도 커밋되어 있다', async () => {
    const attachment = await fixture();
    ai.summarizePost.mockImplementationOnce(async () => {
      const committed = await attachments.findOneByOrFail({
        id: attachment.id,
      });
      expect(committed.status).toBe(Status.ATTACHED);
      expect(committed.postId).not.toBeNull();
      expect(await posts.findOneBy({ id: committed.postId! })).not.toBeNull();
      return null;
    });
    await service.create(ownerId, {
      ...body,
      audioAttachmentId: attachment.id,
    });
    expect(ai.summarizePost).toHaveBeenCalledTimes(1);
  });

  it('같은 첨부에 서로 다른 내용의 동시 요청은 하나만 성공한다', async () => {
    const attachment = await fixture();
    const results = await Promise.allSettled([
      service.create(ownerId, { ...body, audioAttachmentId: attachment.id }),
      service.create(ownerId, {
        ...body,
        content: '다른 내용',
        audioAttachmentId: attachment.id,
      }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    if (!rejected || rejected.status !== 'rejected')
      throw new Error('충돌 응답이 필요합니다.');
    expect(rejected.reason).toBeInstanceOf(ConflictException);
    expect(await posts.count()).toBe(1);
    expect(ai.summarizePost).toHaveBeenCalledTimes(1);
    expect(queue.addNewPostNotificationJob).toHaveBeenCalledTimes(1);
  });

  it('존재하지 않는 첨부이면 게시글을 만들지 않는다', async () => {
    await expect(
      service.create(ownerId, { ...body, audioAttachmentId: randomUUID() }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await posts.count()).toBe(0);
    expectNoEffects();
  });

  it.each([Status.UPLOADING, Status.DELETING, Status.ATTACHED])(
    '상태 %s인 미연결 첨부는 거절한다',
    async (status) => {
      const attachment = await fixture({ status });
      await expect(
        service.create(ownerId, { ...body, audioAttachmentId: attachment.id }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await posts.count()).toBe(0);
      expectNoEffects();
    },
  );

  it.each(['expiresAt', 'durationMs', 'sizeBytes'] as const)(
    '잘못된 %s 조건이면 INSERT도 롤백한다',
    async (field) => {
      const attachment = await fixture(
        field === 'expiresAt' ? { expiresAt: expiredAt } : { [field]: null },
      );
      await expect(
        service.create(ownerId, { ...body, audioAttachmentId: attachment.id }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await posts.count()).toBe(0);
      expect(
        await attachments.findOneByOrFail({ id: attachment.id }),
      ).toMatchObject({ status: Status.READY, postId: null });
      expectNoEffects();
    },
  );

  it('게시글 INSERT 실패 시 첨부를 소비하지 않는다', async () => {
    const attachment = await fixture();
    await expect(
      service.create(ownerId, {
        ...body,
        title: '가'.repeat(101),
        audioAttachmentId: attachment.id,
      }),
    ).rejects.toBeDefined();
    expect(await posts.count()).toBe(0);
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.READY, postId: null });
    expectNoEffects();
  });

  it('동일 첨부·내용의 동시 요청 8개는 게시글을 한 번만 생성한다', async () => {
    const attachment = await fixture();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.create(ownerId, { ...body, audioAttachmentId: attachment.id }),
      ),
    );
    expect(new Set(results.map((post) => post.id)).size).toBe(1);
    expect(await posts.count()).toBe(1);
    expect(ai.summarizePost).toHaveBeenCalledTimes(1);
    expect(queue.addNewPostNotificationJob).toHaveBeenCalledTimes(1);
    expect(cache.deleteByPattern).toHaveBeenCalledTimes(1);
  });

  it('같은 첨부로 다른 내용을 보내면 새 글 없이 충돌을 반환한다', async () => {
    const attachment = await fixture();
    await service.create(ownerId, {
      ...body,
      audioAttachmentId: attachment.id,
    });
    await expect(
      service.create(ownerId, {
        ...body,
        content: '다른 본문',
        audioAttachmentId: attachment.id,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await posts.count()).toBe(1);
    expect(ai.summarizePost).toHaveBeenCalledTimes(1);
    expect(queue.addNewPostNotificationJob).toHaveBeenCalledTimes(1);
  });

  it('정리 대상으로 먼저 전환된 첨부를 다시 연결하지 않는다', async () => {
    const attachment = await fixture({ expiresAt: expiredAt });
    expect(
      await repository.markExpiredForDeletion(source.manager, attachment.id),
    ).toBe(true);
    await expect(
      service.create(ownerId, { ...body, audioAttachmentId: attachment.id }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await posts.count()).toBe(0);
    expectNoEffects();
  });

  it('조회 잠금은 활성 트랜잭션 없이 사용할 수 없다', async () => {
    const attachment = await fixture();
    await expect(
      repository.findOwnedByIdForUpdate(source.manager, attachment.id, ownerId),
    ).rejects.toThrow('An open transaction is required for pessimistic lock.');
  });
});
