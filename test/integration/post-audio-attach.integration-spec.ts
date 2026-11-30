import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AdminPostsController } from '../../src/admin/controllers/admin-posts.controller';
import { AdminPostsService } from '../../src/admin/services/admin-posts.service';
import { JwtStrategy } from '../../src/auth/strategies/jwt.strategy';
import { OpenAiService } from '../../src/ai/services/open-ai/open-ai.service';
import { CacheService } from '../../src/cache/cache.service';
import { createValidationPipe } from '../../src/common/pipes/create-validation-pipe';
import { CreateUsersForCouponTests1790654898020 } from '../../src/database/migrations/1790654898020-CreateUsersForCouponTests';
import { CreatePostsForAudioTests1795405210519 } from '../../src/database/migrations/1795405210519-CreatePostsForAudioTests';
import { CreatePostAudioAttachments1795405569191 } from '../../src/database/migrations/1795405569191-CreatePostAudioAttachments';
import { AddPostAudioCleanupRetry1795578745697 } from '../../src/database/migrations/1795578745697-AddPostAudioCleanupRetry';
import { Post } from '../../src/posts/entities/post.entity';
import { PostsService } from '../../src/posts/services/posts/posts.service';
import { PostsController } from '../../src/posts/controllers/posts/posts.controller';
import { NotificationQueueService } from '../../src/queues/notification-queue/services/notification-queue/notification-queue.service';
import { PostAudioAttachment } from '../../src/upload/entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from '../../src/upload/repositories/post-audio-attachments.repository';
import { PostAudioAttachmentStatus as Status } from '../../src/upload/types/post-audio-attachment-status';
import { User } from '../../src/users/entities/user.entity';
import { UploadService } from '../../src/upload/services/upload/upload.service';
import { PostAudioCleanupService } from '../../src/upload/services/post-audio-cleanup.service';

// .env/AppModule 없이 테스트 DB의 실행별 스키마만 사용한다. AI·캐시·큐는 모의 구현이다.
const schema = `audio_attach_it_${randomUUID().replaceAll('-', '')}`;
describe('게시글 음성 연결 트랜잭션 + PostgreSQL', () => {
  let source: DataSource;
  let module: TestingModule | undefined;
  let app: INestApplication<App> | undefined;
  let schemaCreated = false;
  let service: PostsService;
  let admin: AdminPostsService;
  let cleanup: PostAudioCleanupService;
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
  // 실제 AWS 클라이언트를 만들지 않는다. 정리 DB 동작만 실제로 실행한다.
  const storage = { deletePostAudioFile: jest.fn<Promise<void>, [string]>() };
  const secret = 'audio-delete-integration-only';
  const jwt = new JwtService({ secret });
  const authHeader = (id: number, role: User['role'] = 'USER') =>
    `Bearer ${jwt.sign({ sub: id, type: 'access', role }, { expiresIn: '5m' })}`;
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
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [PostsController, AdminPostsController],
      providers: [
        PostsService,
        AdminPostsService,
        PostAudioCleanupService,
        JwtStrategy,
        { provide: getRepositoryToken(Post), useValue: posts },
        {
          provide: getRepositoryToken(User),
          useValue: source.getRepository(User),
        },
        { provide: DataSource, useValue: source },
        { provide: PostAudioAttachmentsRepository, useValue: repository },
        { provide: UploadService, useValue: storage },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            RESTORE_MODE: 'false',
            EXTERNAL_EFFECTS_ENABLED: 'true',
            JWT_SECRET: secret,
          }),
        },
        { provide: OpenAiService, useValue: ai },
        { provide: CacheService, useValue: cache },
        { provide: NotificationQueueService, useValue: queue },
      ],
    }).compile();
    service = module.get(PostsService);
    admin = module.get(AdminPostsService);
    cleanup = module.get(PostAudioCleanupService);
    app = module.createNestApplication<INestApplication<App>>();
    app.useLogger(false);
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    ai.summarizePost.mockResolvedValue(null);
    queue.addNewPostNotificationJob.mockResolvedValue(undefined);
    cache.deleteByPattern.mockResolvedValue(undefined);
    storage.deletePostAudioFile.mockResolvedValue(undefined);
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
      if (app) await app.close();
      else await module?.close();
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

  // 삭제 경로는 실제 DB 트랜잭션을 사용하고, 외부 저장소만 가짜로 대체한다.
  async function attachedPost() {
    const attachment = await fixture();
    const post = await service.create(ownerId, {
      ...body,
      audioAttachmentId: attachment.id,
    });
    jest.clearAllMocks();
    return { attachment, post };
  }

  it.each(['author', 'admin'] as const)(
    '%s 삭제는 키를 보존하고 즉시 정리 가능한 DELETING 상태로 전환한다',
    async (actor) => {
      const { attachment, post } = await attachedPost();
      await attachments.update(attachment.id, {
        cleanupAttempts: 3,
        cleanupNextAttemptAt: futureAt,
      });
      if (actor === 'author') {
        await expect(service.remove(ownerId, post.id)).resolves.toMatchObject({
          id: post.id,
        });
      } else {
        await expect(admin.remove(post.id)).resolves.toBeUndefined();
      }
      expect(await posts.findOneBy({ id: post.id })).toBeNull();
      const detached = await attachments.findOneByOrFail({ id: attachment.id });
      expect(detached).toMatchObject({
        status: Status.DELETING,
        postId: null,
        objectKey: attachment.objectKey,
        ownerId,
        durationMs: 1000,
        sizeBytes: 100,
        cleanupAttempts: 0,
        cleanupNextAttemptAt: null,
      });
      expect(detached.expiresAt.getTime()).toBeLessThan(futureAt.getTime());
      expect(
        (await repository.findExpiredUnattached(source.manager)).map(
          (row) => row.id,
        ),
      ).toEqual([attachment.id]);
      expect(storage.deletePostAudioFile).not.toHaveBeenCalled();
      expect(cache.deleteByPattern).toHaveBeenCalledTimes(1);
      expect(ai.summarizePost).not.toHaveBeenCalled();
      expect(queue.addNewPostNotificationJob).not.toHaveBeenCalled();
    },
  );

  it.each(['author', 'admin'] as const)(
    '%s는 음성 없는 게시글도 삭제한다',
    async (actor) => {
      const post = await posts.save(
        posts.create({ ...body, authorId: ownerId }),
      );
      if (actor === 'author') await service.remove(ownerId, post.id);
      else await admin.remove(post.id);
      expect(await posts.count()).toBe(0);
      expect(await attachments.count()).toBe(0);
      expect(cache.deleteByPattern).toHaveBeenCalledTimes(1);
    },
  );

  it('다른 작성자의 삭제는 거절하고 첨부와 게시글을 유지한다', async () => {
    const { attachment, post } = await attachedPost();
    const before = await attachments.findOneByOrFail({ id: attachment.id });
    await expect(service.remove(otherId, post.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(await posts.count()).toBe(1);
    expect(await attachments.findOneByOrFail({ id: attachment.id })).toEqual(
      before,
    );
    expectNoEffects();
  });

  it.each(['author', 'admin'] as const)(
    '%s는 존재하지 않는 게시글에 404를 반환한다',
    async (actor) => {
      const missingId = 2147483647;
      await expect(
        actor === 'author'
          ? service.remove(ownerId, missingId)
          : admin.remove(missingId),
      ).rejects.toBeInstanceOf(NotFoundException);
      expectNoEffects();
    },
  );

  it.each(['author', 'admin'] as const)(
    '%s 삭제 SQL이 실패하면 앞서 변경한 음성 상태도 롤백한다',
    async (actor) => {
      const { attachment, post } = await attachedPost();
      const before = await attachments.findOneByOrFail({ id: attachment.id });
      // 이 실행의 임시 스키마에만 실패 트리거를 설치한다.
      await source.query(`CREATE FUNCTION "${schema}".reject_post_delete()
        RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'test delete failure'; END; $$`);
      try {
        await source.query(`CREATE TRIGGER reject_post_delete BEFORE DELETE
          ON "${schema}".posts FOR EACH ROW
          EXECUTE FUNCTION "${schema}".reject_post_delete()`);
        await expect(
          actor === 'author'
            ? service.remove(ownerId, post.id)
            : admin.remove(post.id),
        ).rejects.toThrow('test delete failure');
        expect(await posts.count()).toBe(1);
        expect(
          await attachments.findOneByOrFail({ id: attachment.id }),
        ).toEqual(before);
        expectNoEffects();
      } finally {
        await source.query(
          `DROP TRIGGER IF EXISTS reject_post_delete ON "${schema}".posts`,
        );
        await source.query(`DROP FUNCTION "${schema}".reject_post_delete()`);
      }
    },
  );

  it('작성자와 관리자 동시 삭제는 한 번만 성공한다', async () => {
    const { attachment, post } = await attachedPost();
    const results = await Promise.allSettled([
      service.remove(ownerId, post.id),
      admin.remove(post.id),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    if (!rejected || rejected.status !== 'rejected')
      throw new Error('404 응답이 필요합니다.');
    expect(rejected.reason).toBeInstanceOf(NotFoundException);
    expect(await posts.count()).toBe(0);
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.DELETING, postId: null });
    expect(cache.deleteByPattern).toHaveBeenCalledTimes(1);
  });

  it('게시글 삭제 커밋 후 캐시 실패가 DB 삭제를 되돌리지는 않는다', async () => {
    const { attachment, post } = await attachedPost();
    cache.deleteByPattern.mockRejectedValueOnce(new Error('cache unavailable'));
    await expect(service.remove(ownerId, post.id)).rejects.toThrow(
      'cache unavailable',
    );
    expect(await posts.count()).toBe(0);
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.DELETING, postId: null });
  });

  it('분리된 음성은 가짜 S3 삭제 성공 후에만 원장에서 제거한다', async () => {
    const { attachment, post } = await attachedPost();
    await service.remove(ownerId, post.id);
    storage.deletePostAudioFile.mockImplementationOnce(async (key) => {
      expect(key).toBe(attachment.objectKey);
      expect(
        await attachments.findOneByOrFail({ id: attachment.id }),
      ).toMatchObject({ status: Status.DELETING, postId: null });
    });
    await expect(cleanup.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
    expect(await attachments.count()).toBe(0);
    expect(storage.deletePostAudioFile).toHaveBeenCalledTimes(1);
  });

  it('S3 삭제 실패 시 키와 재시도 정보를 보존하고 다음 시도에서 정리한다', async () => {
    const { attachment, post } = await attachedPost();
    await admin.remove(post.id);
    storage.deletePostAudioFile.mockRejectedValueOnce(
      new Error('fake storage unavailable'),
    );
    await expect(cleanup.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 0,
      skipped: 0,
      failed: 1,
    });
    const failed = await attachments.findOneByOrFail({ id: attachment.id });
    expect(failed).toMatchObject({
      status: Status.DELETING,
      postId: null,
      objectKey: attachment.objectKey,
      cleanupAttempts: 1,
    });
    expect(failed.cleanupNextAttemptAt).toBeInstanceOf(Date);
    expect(await repository.findExpiredUnattached(source.manager)).toEqual([]);
    await attachments.update(attachment.id, {
      cleanupNextAttemptAt: expiredAt,
    });
    await expect(cleanup.runBatch()).resolves.toEqual({
      scanned: 1,
      deleted: 1,
      skipped: 0,
      failed: 0,
    });
    expect(await attachments.count()).toBe(0);
    expect(storage.deletePostAudioFile.mock.calls).toEqual([
      [attachment.objectKey],
      [attachment.objectKey],
    ]);
  });

  it('분리 조건에 맞지 않는 첨부는 변경하지 않는다', async () => {
    const { attachment, post } = await attachedPost();
    const unattached = await fixture();
    const before = await attachments.findOneByOrFail({ id: unattached.id });
    await source.transaction(async (manager) => {
      expect(await repository.detachForPostDeletion(manager, post.id + 1)).toBe(
        0,
      );
      expect(await repository.detachForPostDeletion(manager, post.id)).toBe(1);
      expect(await repository.detachForPostDeletion(manager, post.id)).toBe(0);
    });
    expect(await attachments.findOneByOrFail({ id: unattached.id })).toEqual(
      before,
    );
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.DELETING, postId: null });
  });

  it('작성자 삭제 HTTP 응답을 유지하고 음성 원장은 정리 대기로 남긴다', async () => {
    const { attachment, post } = await attachedPost();
    const response = await request(app!.getHttpServer())
      .delete(`/posts/${post.id}`)
      .set('Authorization', authHeader(ownerId))
      .expect(200);
    expect(response.body as unknown).toMatchObject({
      id: post.id,
      title: body.title,
    });
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.DELETING, postId: null });
  });

  it('관리자 JWT로 다른 작성자의 글을 삭제하면 204를 반환한다', async () => {
    const { attachment, post } = await attachedPost();
    await request(app!.getHttpServer())
      .delete(`/admin/posts/${post.id}`)
      .set('Authorization', authHeader(otherId, 'ADMIN'))
      .expect(204);
    expect(await posts.count()).toBe(0);
    expect(
      await attachments.findOneByOrFail({ id: attachment.id }),
    ).toMatchObject({ status: Status.DELETING, postId: null });
  });

  it.each(['anonymous', 'invalid', 'refresh', 'user'] as const)(
    '관리자 삭제는 %s 요청을 차단한다',
    async (kind) => {
      const { attachment, post } = await attachedPost();
      const req = request(app!.getHttpServer()).delete(
        `/admin/posts/${post.id}`,
      );
      if (kind === 'invalid') req.set('Authorization', 'Bearer invalid');
      if (kind === 'refresh')
        req.set(
          'Authorization',
          `Bearer ${jwt.sign({ sub: otherId, type: 'refresh', role: 'ADMIN' })}`,
        );
      if (kind === 'user') req.set('Authorization', authHeader(ownerId));
      await req.expect(kind === 'user' ? 403 : 401);
      expect(await posts.count()).toBe(1);
      expect(
        await attachments.findOneByOrFail({ id: attachment.id }),
      ).toMatchObject({ status: Status.ATTACHED, postId: post.id });
      expectNoEffects();
    },
  );
});
