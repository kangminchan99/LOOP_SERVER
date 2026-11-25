import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { CreateUsersForCouponTests1790654898020 } from '../../src/database/migrations/1790654898020-CreateUsersForCouponTests';
import { CreatePostsForAudioTests1795405210519 } from '../../src/database/migrations/1795405210519-CreatePostsForAudioTests';
import { CreatePostAudioAttachments1795405569191 } from '../../src/database/migrations/1795405569191-CreatePostAudioAttachments';
import { AddPostAudioCleanupRetry1795578745697 } from '../../src/database/migrations/1795578745697-AddPostAudioCleanupRetry';
import { Post } from '../../src/posts/entities/post.entity';
import { POST_AUDIO_LIMITS } from '../../src/upload/constants/post-audio.constants';
import { PostAudioAttachment } from '../../src/upload/entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from '../../src/upload/repositories/post-audio-attachments.repository';
import { PostAudioAttachmentStatus as Status } from '../../src/upload/types/post-audio-attachment-status';
import { User } from '../../src/users/entities/user.entity';

// .env/AppModule를 읽지 않고 테스트 DB의 실행별 전용 스키마만 사용한다.
const schema = `audio_cleanup_it_${randomUUID().replaceAll('-', '')}`;

describe('음성 정리 후보 조회·삭제 대상 전환 + PostgreSQL', () => {
  let source: DataSource;
  let schemaCreated = false;
  let attachments: Repository<PostAudioAttachment>;
  let users: Repository<User>;
  let posts: Repository<Post>;
  let ownerId: number;
  let expiredAt: Date;
  let futureAt: Date;
  const repository = new PostAudioAttachmentsRepository();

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
      migrationsTableName: 'audio_test_migrations',
      synchronize: false,
      dropSchema: false,
      migrationsRun: false,
      installExtensions: false,
      extra: {
        max: 2,
        connectionTimeoutMillis: 3000,
        options: `-c search_path=${schema},public -c lock_timeout=3000 -c statement_timeout=5000`,
      },
    });
    await source.initialize();
    const identity = await source.query<
      { database: string; username: string }[]
    >('SELECT current_database() AS database, current_user AS username');
    expect(identity).toEqual([
      { database: 'loop_integration_test', username: 'loop_test' },
    ]);

    // 공유 확장은 public에 두고 테스트 종료 시 삭제하지 않는다.
    await source.query(
      'CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public',
    );
    await source.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await source.runMigrations({ transaction: 'all' });
    attachments = source.getRepository(PostAudioAttachment);
    users = source.getRepository(User);
    posts = source.getRepository(Post);
  });

  beforeEach(async () => {
    await attachments.createQueryBuilder().delete().execute();
    await posts.createQueryBuilder().delete().execute();
    await users.createQueryBuilder().delete().execute();
    ownerId = (await users.save({ nickname: '음성 정리 테스트' })).id;
    const [clock] = await source.query<{ now: Date }[]>(
      'SELECT clock_timestamp() AS now',
    );
    expiredAt = new Date(clock.now.getTime() - 3_600_000);
    futureAt = new Date(clock.now.getTime() + 3_600_000);
  });

  afterAll(async () => {
    if (!source?.isInitialized) return;
    try {
      // 테스트에서 생성한 스키마만 제거한다. public/개발 DB는 삭제하지 않는다.
      if (schemaCreated) await source.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await source.destroy();
    }
  });

  function fixture(
    status: Status,
    expiresAt: Date,
    postId: number | null = null,
  ) {
    const id = randomUUID();
    return {
      id,
      ownerId,
      objectKey: `post-audio/${id}.m4a`,
      durationMs: 1000,
      sizeBytes: 100,
      status,
      postId,
      expiresAt,
    };
  }

  it('재시도 컬럼의 기본값은 횟수 0과 다음 시각 NULL이다', async () => {
    const saved = await attachments.save(fixture(Status.READY, expiredAt));
    const found = await attachments.findOneByOrFail({ id: saved.id });
    expect(found.cleanupAttempts).toBe(0);
    expect(found.cleanupNextAttemptAt).toBeNull();
  });

  it('DB 제약으로 음수 정리 시도 횟수를 거절한다', async () => {
    await expect(
      attachments.save({
        ...fixture(Status.DELETING, expiredAt),
        cleanupAttempts: -1,
      }),
    ).rejects.toMatchObject({
      driverError: {
        code: '23514',
        constraint: 'CHK_post_audio_cleanup_attempts',
      },
    });
    expect(await attachments.count()).toBe(0);
  });

  it('만료된 UPLOADING·READY·DELETING만 조회하고 유효한 첨부와 연결된 첨부는 제외한다', async () => {
    const post = await posts.save({
      title: '첨부 연결 확인',
      content: '테스트 본문',
      authorId: ownerId,
    });
    const candidates = await attachments.save([
      fixture(Status.UPLOADING, expiredAt),
      fixture(Status.READY, expiredAt),
      fixture(Status.DELETING, expiredAt),
    ]);
    await attachments.save([
      fixture(Status.UPLOADING, futureAt),
      fixture(Status.READY, futureAt),
      fixture(Status.DELETING, futureAt),
      fixture(Status.ATTACHED, expiredAt, post.id),
      fixture(Status.ATTACHED, expiredAt),
    ]);

    const found = await repository.findExpiredUnattached(source.manager);
    expect(found.map((row) => row.id)).toEqual(
      candidates.map((row) => row.id).sort(),
    );
  });

  it('상태가 READY여도 게시글 ID가 있으면 후보에서 제외한다', async () => {
    const post = await posts.save({
      title: '연결 보호',
      content: '테스트 본문',
      authorId: ownerId,
    });
    await attachments.save(fixture(Status.READY, expiredAt, post.id));
    expect(await repository.findExpiredUnattached(source.manager)).toEqual([]);
  });

  it('계정 삭제로 ownerId가 NULL이 된 만료 미연결 첨부도 조회한다', async () => {
    const saved = await attachments.save(fixture(Status.READY, expiredAt));
    await users.delete(ownerId);
    const found = await repository.findExpiredUnattached(source.manager);
    expect(found.map((row) => row.id)).toEqual([saved.id]);
    expect(found[0].ownerId).toBeNull();
  });

  it('오래 만료된 순서로 최대 배치 크기만 반환한다', async () => {
    const rows = Array.from(
      { length: POST_AUDIO_LIMITS.cleanupBatchSize + 5 },
      (_, index) =>
        fixture(Status.READY, new Date(expiredAt.getTime() - index * 1000)),
    );
    await attachments.save(rows);
    const found = await repository.findExpiredUnattached(source.manager);
    expect(found).toHaveLength(POST_AUDIO_LIMITS.cleanupBatchSize);
    expect(found.map((row) => row.id)).toEqual(
      [...rows]
        .reverse()
        .slice(0, POST_AUDIO_LIMITS.cleanupBatchSize)
        .map((row) => row.id),
    );
  });

  it('만료 시각이 같으면 ID 순서로 정렬하고 조회만으로 상태를 변경하지 않는다', async () => {
    const rows = [
      fixture(Status.READY, expiredAt),
      fixture(Status.UPLOADING, expiredAt),
      fixture(Status.DELETING, expiredAt),
    ];
    await attachments.save(rows);
    const found = await repository.findExpiredUnattached(source.manager);
    expect(found.map((row) => row.id)).toEqual(
      rows.map((row) => row.id).sort(),
    );
    expect(await attachments.count()).toBe(rows.length);
    for (const original of rows) {
      const unchanged = await attachments.findOneByOrFail({ id: original.id });
      expect(unchanged.status).toBe(original.status);
      expect(unchanged.postId).toBeNull();
    }
  });

  describe('재시도 시각에 따른 후보 필터', () => {
    it.each([Status.UPLOADING, Status.READY, Status.DELETING])(
      '%s 상태가 만료됐어도 다음 시도가 미래이면 조회하지 않는다',
      async (status) => {
        await attachments.save({
          ...fixture(status, expiredAt),
          cleanupNextAttemptAt: futureAt,
        });
        expect(await repository.findExpiredUnattached(source.manager)).toEqual(
          [],
        );
      },
    );

    it.each([Status.UPLOADING, Status.READY, Status.DELETING])(
      '%s 상태의 재시도 대기가 끝났으면 조회하고 재시도 정보는 변경하지 않는다',
      async (status) => {
        const saved = await attachments.save({
          ...fixture(status, expiredAt),
          cleanupAttempts: 2,
          cleanupNextAttemptAt: new Date(expiredAt.getTime() + 1000),
        });
        const found = await repository.findExpiredUnattached(source.manager);
        expect(found.map((row) => row.id)).toEqual([saved.id]);
        const unchanged = await attachments.findOneByOrFail({ id: saved.id });
        expect(unchanged.cleanupAttempts).toBe(2);
        expect(unchanged.cleanupNextAttemptAt).toEqual(
          saved.cleanupNextAttemptAt,
        );
        expect(unchanged.expiresAt).toEqual(saved.expiresAt);
        expect(unchanged.status).toBe(status);
      },
    );

    it('대기 대상이 50개를 넘어도 SQL 필터 후 실제 처리 후보를 선택한다', async () => {
      const waiting = Array.from(
        { length: POST_AUDIO_LIMITS.cleanupBatchSize + 5 },
        () => ({
          ...fixture(
            Status.DELETING,
            new Date(expiredAt.getTime() - 3_600_000),
          ),
          cleanupNextAttemptAt: futureAt,
        }),
      );
      const eligible = [
        fixture(Status.READY, expiredAt),
        fixture(Status.UPLOADING, expiredAt),
        fixture(Status.DELETING, expiredAt),
      ];
      await attachments.save([...waiting, ...eligible]);

      const found = await repository.findExpiredUnattached(source.manager);
      expect(found.map((row) => row.id)).toEqual(
        eligible.map((row) => row.id).sort(),
      );
    });

    it('재시도 시각이 지났어도 첨부 자체가 아직 유효하면 조회하지 않는다', async () => {
      await attachments.save({
        ...fixture(Status.DELETING, futureAt),
        cleanupNextAttemptAt: expiredAt,
      });
      expect(await repository.findExpiredUnattached(source.manager)).toEqual(
        [],
      );
    });
  });

  describe('markExpiredForDeletion', () => {
    it.each([Status.UPLOADING, Status.READY, Status.DELETING])(
      '%s 첨부의 재시도 시각이 미래이면 전환하지 않는다',
      async (status) => {
        const saved = await attachments.save({
          ...fixture(status, expiredAt),
          cleanupAttempts: 2,
          cleanupNextAttemptAt: futureAt,
        });
        expect(
          await repository.markExpiredForDeletion(source.manager, saved.id),
        ).toBe(false);
        const found = await attachments.findOneByOrFail({ id: saved.id });
        expect(found.status).toBe(status);
        expect(found.cleanupAttempts).toBe(2);
        expect(found.cleanupNextAttemptAt).toEqual(futureAt);
      },
    );

    it.each([Status.UPLOADING, Status.READY, Status.DELETING])(
      '%s 첨부의 재시도 대기가 끝났으면 전환한다',
      async (status) => {
        const saved = await attachments.save({
          ...fixture(status, expiredAt),
          cleanupNextAttemptAt: new Date(expiredAt.getTime() + 1000),
        });
        expect(
          await repository.markExpiredForDeletion(source.manager, saved.id),
        ).toBe(true);
        expect(
          (await attachments.findOneByOrFail({ id: saved.id })).status,
        ).toBe(Status.DELETING);
      },
    );

    it('조회 이후 재시도 시각이 미래로 변경되면 삭제 대상 전환을 중단한다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      expect(
        (await repository.findExpiredUnattached(source.manager)).map(
          (row) => row.id,
        ),
      ).toContain(saved.id);
      await attachments.update(saved.id, { cleanupNextAttemptAt: futureAt });
      expect(
        await repository.markExpiredForDeletion(source.manager, saved.id),
      ).toBe(false);
      expect(
        (await attachments.findOneByOrFail({ id: saved.id }))
          .cleanupNextAttemptAt,
      ).toEqual(futureAt);
    });

    it.each([Status.UPLOADING, Status.READY, Status.DELETING])(
      '만료된 미연결 %s 첨부를 DELETING으로 전환하고 객체 키를 보존한다',
      async (status) => {
        const saved = await attachments.save(fixture(status, expiredAt));

        expect(
          await repository.markExpiredForDeletion(source.manager, saved.id),
        ).toBe(true);
        const found = await attachments.findOneByOrFail({ id: saved.id });
        expect(found.status).toBe(Status.DELETING);
        expect(found.objectKey).toBe(saved.objectKey);
        expect(found.postId).toBeNull();
        expect(await attachments.count()).toBe(1);
      },
    );

    it.each([Status.UPLOADING, Status.READY, Status.DELETING])(
      '아직 만료되지 않은 %s 첨부는 전환하지 않는다',
      async (status) => {
        const saved = await attachments.save(fixture(status, futureAt));
        expect(
          await repository.markExpiredForDeletion(source.manager, saved.id),
        ).toBe(false);
        expect(
          (await attachments.findOneByOrFail({ id: saved.id })).status,
        ).toBe(status);
      },
    );

    it('후보 조회 이후 게시글에 연결된 첨부는 전환하지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.READY, expiredAt));
      expect(
        (await repository.findExpiredUnattached(source.manager)).map(
          (row) => row.id,
        ),
      ).toContain(saved.id);
      const post = await posts.save({
        title: '연결 경쟁',
        content: '테스트',
        authorId: ownerId,
      });
      await attachments.update(saved.id, {
        postId: post.id,
        status: Status.ATTACHED,
      });

      expect(
        await repository.markExpiredForDeletion(source.manager, saved.id),
      ).toBe(false);
      const found = await attachments.findOneByOrFail({ id: saved.id });
      expect(found.status).toBe(Status.ATTACHED);
      expect(found.postId).toBe(post.id);
    });

    it('후보 조회 이후 만료 시각이 변경됐으면 DB 조건을 다시 확인한다', async () => {
      const saved = await attachments.save(
        fixture(Status.UPLOADING, expiredAt),
      );
      expect(
        await repository.findExpiredUnattached(source.manager),
      ).toHaveLength(1);
      await attachments.update(saved.id, { expiresAt: futureAt });

      expect(
        await repository.markExpiredForDeletion(source.manager, saved.id),
      ).toBe(false);
      expect((await attachments.findOneByOrFail({ id: saved.id })).status).toBe(
        Status.UPLOADING,
      );
    });

    it('postId가 NULL이어도 ATTACHED 상태는 전환하지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.ATTACHED, expiredAt));
      expect(
        await repository.markExpiredForDeletion(source.manager, saved.id),
      ).toBe(false);
      expect((await attachments.findOneByOrFail({ id: saved.id })).status).toBe(
        Status.ATTACHED,
      );
    });

    it('탈퇴로 소유자가 NULL인 만료 첨부도 정리 대상으로 전환한다', async () => {
      const saved = await attachments.save(fixture(Status.READY, expiredAt));
      await users.delete(ownerId);

      expect(
        await repository.markExpiredForDeletion(source.manager, saved.id),
      ).toBe(true);
      const found = await attachments.findOneByOrFail({ id: saved.id });
      expect(found.ownerId).toBeNull();
      expect(found.status).toBe(Status.DELETING);
    });

    it('존재하지 않는 첨부는 false를 반환한다', async () => {
      expect(
        await repository.markExpiredForDeletion(source.manager, randomUUID()),
      ).toBe(false);
    });

    it('동일 첨부에 대한 동시 전환을 허용하되 기록과 객체 키는 보존한다', async () => {
      const saved = await attachments.save(fixture(Status.READY, expiredAt));
      const results = await Promise.all([
        repository.markExpiredForDeletion(source.manager, saved.id),
        repository.markExpiredForDeletion(source.manager, saved.id),
      ]);
      // 이 메서드는 작업자 독점 잠금이 아니라 재시도 가능한 상태 전환이다.
      expect(results).toEqual([true, true]);
      const found = await attachments.findOneByOrFail({ id: saved.id });
      expect(found.status).toBe(Status.DELETING);
      expect(found.objectKey).toBe(saved.objectKey);
    });
  });

  describe('scheduleCleanupRetry', () => {
    async function databaseNowMs(): Promise<number> {
      const [clock] = await source.query<{ now: Date }[]>(
        'SELECT clock_timestamp() AS now',
      );
      return clock.now.getTime();
    }

    it.each([0, 1, 2, 3, 4, 10, 1000])(
      '기존 실패 횟수 %i에서 DB 시각 기준 지수 대기와 최대 간격을 적용한다',
      async (attempts) => {
        const saved = await attachments.save({
          ...fixture(Status.DELETING, expiredAt),
          cleanupAttempts: attempts,
        });
        const before = await databaseNowMs();
        expect(
          await repository.scheduleCleanupRetry(
            source.manager,
            saved.id,
            saved.objectKey,
          ),
        ).toBe(true);
        const after = await databaseNowMs();
        const found = await attachments.findOneByOrFail({ id: saved.id });
        const delay = Math.min(
          POST_AUDIO_LIMITS.cleanupRetryBaseMs * 2 ** Math.min(attempts, 10),
          POST_AUDIO_LIMITS.cleanupRetryMaxMs,
        );
        expect(found.cleanupAttempts).toBe(attempts + 1);
        expect(found.cleanupNextAttemptAt).toBeInstanceOf(Date);
        // PostgreSQL TIMESTAMP(3)의 밀리초 반올림을 고려한다.
        expect(found.cleanupNextAttemptAt!.getTime()).toBeGreaterThanOrEqual(
          before + delay - 2,
        );
        expect(found.cleanupNextAttemptAt!.getTime()).toBeLessThanOrEqual(
          after + delay + 2,
        );
        expect(found.expiresAt).toEqual(saved.expiresAt);
        expect(found.objectKey).toBe(saved.objectKey);
        expect(found.status).toBe(Status.DELETING);
        expect(await repository.findExpiredUnattached(source.manager)).toEqual(
          [],
        );
      },
    );

    it('연속된 실패 기록은 다음 간격을 늘리고 재시도 정보를 보존한다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      await repository.scheduleCleanupRetry(
        source.manager,
        saved.id,
        saved.objectKey,
      );
      const first = await attachments.findOneByOrFail({ id: saved.id });
      await repository.scheduleCleanupRetry(
        source.manager,
        saved.id,
        saved.objectKey,
      );
      const second = await attachments.findOneByOrFail({ id: saved.id });
      expect(second.cleanupAttempts).toBe(2);
      expect(second.cleanupNextAttemptAt!.getTime()).toBeGreaterThan(
        first.cleanupNextAttemptAt!.getTime(),
      );
      expect(await attachments.count()).toBe(1);
    });

    it('존재하지 않는 ID로 다른 기록을 변경하지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      expect(
        await repository.scheduleCleanupRetry(
          source.manager,
          randomUUID(),
          saved.objectKey,
        ),
      ).toBe(false);
      const found = await attachments.findOneByOrFail({ id: saved.id });
      expect(found.cleanupAttempts).toBe(0);
      expect(found.cleanupNextAttemptAt).toBeNull();
    });

    it('다른 객체 키로 재시도를 기록하지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      expect(
        await repository.scheduleCleanupRetry(
          source.manager,
          saved.id,
          'post-audio/another.m4a',
        ),
      ).toBe(false);
      expect(
        (await attachments.findOneByOrFail({ id: saved.id })).cleanupAttempts,
      ).toBe(0);
    });

    it.each([Status.UPLOADING, Status.READY, Status.ATTACHED])(
      '%s 상태에는 재시도 정보를 기록하지 않는다',
      async (status) => {
        const saved = await attachments.save(fixture(status, expiredAt));
        expect(
          await repository.scheduleCleanupRetry(
            source.manager,
            saved.id,
            saved.objectKey,
          ),
        ).toBe(false);
        const found = await attachments.findOneByOrFail({ id: saved.id });
        expect(found.status).toBe(status);
        expect(found.cleanupAttempts).toBe(0);
        expect(found.cleanupNextAttemptAt).toBeNull();
      },
    );

    it('게시글에 연결된 첨부에는 재시도를 기록하지 않는다', async () => {
      const post = await posts.save({
        title: '재시도 보호',
        content: '테스트',
        authorId: ownerId,
      });
      const saved = await attachments.save(
        fixture(Status.DELETING, expiredAt, post.id),
      );
      expect(
        await repository.scheduleCleanupRetry(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(false);
      expect(
        (await attachments.findOneByOrFail({ id: saved.id })).cleanupAttempts,
      ).toBe(0);
    });

    it('아직 만료되지 않은 첨부에는 재시도를 기록하지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, futureAt));
      expect(
        await repository.scheduleCleanupRetry(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(false);
      expect(
        (await attachments.findOneByOrFail({ id: saved.id })).cleanupAttempts,
      ).toBe(0);
    });

    it('탈퇴한 소유자의 정리 재시도도 기록할 수 있다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      await users.delete(ownerId);
      expect(
        await repository.scheduleCleanupRetry(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(true);
      const found = await attachments.findOneByOrFail({ id: saved.id });
      expect(found.ownerId).toBeNull();
      expect(found.cleanupAttempts).toBe(1);
    });

    it('동시에 두 실패를 기록해도 횟수 증가가 유실되지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      const before = await databaseNowMs();
      const results = await Promise.all([
        repository.scheduleCleanupRetry(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
        repository.scheduleCleanupRetry(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ]);
      const after = await databaseNowMs();
      const found = await attachments.findOneByOrFail({ id: saved.id });
      expect(results).toEqual([true, true]);
      expect(found.cleanupAttempts).toBe(2);
      expect(found.cleanupNextAttemptAt!.getTime()).toBeGreaterThanOrEqual(
        before + POST_AUDIO_LIMITS.cleanupRetryBaseMs * 2 - 2,
      );
      expect(found.cleanupNextAttemptAt!.getTime()).toBeLessThanOrEqual(
        after + POST_AUDIO_LIMITS.cleanupRetryBaseMs * 2 + 2,
      );
    });
  });

  describe('deleteAfterStorageCleanup', () => {
    it('만료·미연결·DELETING 기록만 삭제하고 반복 삭제는 false를 반환한다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(true);
      expect(await attachments.findOneBy({ id: saved.id })).toBeNull();
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(false);
    });

    it.each([Status.UPLOADING, Status.READY, Status.ATTACHED])(
      '만료됐어도 %s 상태인 기록은 삭제하지 않는다',
      async (status) => {
        const saved = await attachments.save(fixture(status, expiredAt));
        expect(
          await repository.deleteAfterStorageCleanup(
            source.manager,
            saved.id,
            saved.objectKey,
          ),
        ).toBe(false);
        expect(
          (await attachments.findOneByOrFail({ id: saved.id })).status,
        ).toBe(status);
      },
    );

    it('아직 만료되지 않은 DELETING 기록은 보존한다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, futureAt));
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(false);
      expect(await attachments.count()).toBe(1);
    });

    it('첨부 ID와 객체 키가 서로 다른 기록을 가리키면 둘 다 보존한다', async () => {
      const first = await attachments.save(fixture(Status.DELETING, expiredAt));
      const second = await attachments.save(
        fixture(Status.DELETING, expiredAt),
      );
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          first.id,
          second.objectKey,
        ),
      ).toBe(false);
      expect(await attachments.count()).toBe(2);
    });

    it('DELETING 상태여도 게시글에 연결된 기록은 보존한다', async () => {
      const post = await posts.save({
        title: '삭제 보호',
        content: '테스트',
        authorId: ownerId,
      });
      const saved = await attachments.save(
        fixture(Status.DELETING, expiredAt, post.id),
      );
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(false);
      expect((await attachments.findOneByOrFail({ id: saved.id })).postId).toBe(
        post.id,
      );
    });

    it('탈퇴한 소유자의 정리 완료 기록도 삭제할 수 있다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      await users.delete(ownerId);
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ).toBe(true);
      expect(await attachments.count()).toBe(0);
    });

    it('존재하지 않는 첨부 ID로 다른 기록을 삭제하지 않는다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      expect(
        await repository.deleteAfterStorageCleanup(
          source.manager,
          randomUUID(),
          saved.objectKey,
        ),
      ).toBe(false);
      expect(await attachments.count()).toBe(1);
    });

    it('동시 삭제 시 한 요청만 삭제 성공하고 다른 요청은 false를 반환한다', async () => {
      const saved = await attachments.save(fixture(Status.DELETING, expiredAt));
      const results = await Promise.all([
        repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
        repository.deleteAfterStorageCleanup(
          source.manager,
          saved.id,
          saved.objectKey,
        ),
      ]);
      expect(results.sort()).toEqual([false, true]);
      expect(await attachments.count()).toBe(0);
    });
  });
});
