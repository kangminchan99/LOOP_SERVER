import type { INestApplication } from '@nestjs/common';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { deferred } from '../../test/helpers/deferred';
import { CacheService } from '../cache/cache.service';
import { RestoreReadOnlyGuard } from '../common/guards/restore-read-only.guard';
import { createShutdownMiddleware } from '../shutdown/shutdown-http';
import { ShutdownState } from '../shutdown/shutdown-state.service';
import { HealthModule } from './health.module';

const database = {
  isInitialized: true,
  query: jest.fn<Promise<unknown>, [string]>(),
};

// 실제 TypeORM 모듈처럼 전역에서 기본 DataSource를 주입한다.
@Global()
@Module({
  providers: [{ provide: DataSource, useValue: database }],
  exports: [DataSource],
})
class TestDatabaseModule {}

describe('Health HTTP endpoints', () => {
  let app: INestApplication<App>;
  const cache = { pingForReadiness: jest.fn<Promise<boolean>, []>() };
  let restoreMode: 'true' | 'false' = 'false';

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        TestDatabaseModule,
        HealthModule,
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1 }]),
      ],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'RESTORE_MODE' ? restoreMode : undefined,
          },
        },
        { provide: APP_GUARD, useClass: RestoreReadOnlyGuard },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    })
      .overrideProvider(CacheService)
      .useValue(cache)
      .compile();

    app = module.createNestApplication<INestApplication<App>>();
    app.useLogger(false);
    app.use(createShutdownMiddleware(module.get(ShutdownState)));
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    restoreMode = 'false';
    database.query.mockReset().mockResolvedValue([{ '?column?': 1 }]);
    cache.pingForReadiness.mockReset().mockResolvedValue(true);
  });

  it('answers repeated liveness requests without querying dependencies', async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await request(app.getHttpServer())
        .get('/livez')
        .expect('Cache-Control', 'no-store')
        .expect(200, { status: 'alive' });
    }

    expect(database.query).not.toHaveBeenCalled();
    expect(cache.pingForReadiness).not.toHaveBeenCalled();
  });

  it('answers repeated readiness requests even with a one-request rate limit', async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await request(app.getHttpServer())
        .get('/readyz')
        .expect('Cache-Control', 'no-store')
        .expect(200, { status: 'ready' });
    }
  });

  it('returns a generic 503 without exposing connection errors', async () => {
    database.query.mockRejectedValueOnce(
      new Error('internal database address'),
    );

    await request(app.getHttpServer())
      .get('/readyz')
      .expect('Cache-Control', 'no-store')
      .expect(503, { status: 'not_ready' });

    await request(app.getHttpServer()).get('/livez').expect(200);
  });

  it('allows read-only probes through the restore guard', async () => {
    restoreMode = 'true';

    await request(app.getHttpServer()).get('/livez').expect(200);
    await request(app.getHttpServer()).get('/readyz').expect(200);
  });

  it('rechecks drain status before returning a pending readiness result', async () => {
    const started = deferred<void>();
    const finish = deferred<unknown>();
    database.query.mockImplementationOnce(() => {
      started.resolve();
      return finish.promise;
    });

    const ready = request(app.getHttpServer())
      .get('/readyz')
      .expect(503, { status: 'not_ready' })
      .then(() => undefined);

    await started.promise;
    app.get(ShutdownState).startDraining();
    finish.resolve([]);
    await ready;

    await request(app.getHttpServer()).get('/readyz').expect(503);
    await request(app.getHttpServer()).get('/livez').expect(200);
    expect(database.query).toHaveBeenCalledTimes(1);
  });
});
