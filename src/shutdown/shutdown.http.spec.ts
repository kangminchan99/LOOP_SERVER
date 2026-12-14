import type { INestApplication } from '@nestjs/common';
import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { io } from 'socket.io-client';
import { deferred } from '../../test/helpers/deferred';
import { AdminSseController } from '../admin-sse/controllers/admin-sse/admin-sse.controller';
import { AdminSseService } from '../admin-sse/services/admin-sse.service';
import { AdminGuard } from '../auth/guards/admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ChatGateway } from '../chat/gateways/chat.gateway';
import { ChatMessagesService } from '../chat/services/chat-messages.service';
import { DrainSocketAdapter } from './drain-socket.adapter';
import { createShutdownHandler } from './graceful-shutdown';
import { createShutdownMiddleware } from './shutdown-http';
import { ShutdownModule } from './shutdown.module';
import { ShutdownState } from './shutdown-state.service';

const startHttp = jest.fn();
const join = jest.fn<Promise<void>, []>();

@Controller()
class TestController {
  @Get('work')
  work(): Promise<string> {
    return startHttp() as Promise<string>;
  }
}

describe('HTTP, SSE and WebSocket drain', () => {
  let app: INestApplication;
  let url: string;
  let shutdown: ShutdownState;

  beforeEach(async () => {
    startHttp.mockReset();
    join.mockReset();
    const module = await Test.createTestingModule({
      imports: [ShutdownModule],
      controllers: [TestController, AdminSseController],
      providers: [
        ChatGateway,
        {
          provide: AdminSseService,
          useValue: { getServerStatus: () => ({ uptime: 1 }) },
        },
        {
          provide: ChatMessagesService,
          useValue: { assertActiveParticipant: join },
        },
        {
          provide: JwtService,
          useValue: { verify: () => ({ sub: 7, type: 'access' }) },
        },
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => 'test-secret' },
        },
      ],
    })
      .overrideGuard(AdminGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    app.useLogger(false);
    shutdown = app.get(ShutdownState);
    app.use(createShutdownMiddleware(shutdown));
    app.useWebSocketAdapter(new DrainSocketAdapter(app, shutdown));
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  it('closes SSE, rejects new work and lets admitted HTTP and chat finish before closing the server', async () => {
    const existingHttp = deferred<string>();
    const enteredHttp = deferred<void>();
    startHttp.mockImplementationOnce(() => {
      enteredHttp.resolve();
      return existingHttp.promise;
    });
    const existingChat = deferred<void>();
    const enteredChat = deferred<void>();
    join.mockImplementationOnce(() => {
      enteredChat.resolve();
      return existingChat.promise;
    });

    const client = io(url, {
      transports: ['websocket'],
      reconnection: false,
      auth: { token: 'token' },
      autoConnect: false,
    });
    const rejectedClient = io(url, {
      transports: ['websocket'],
      reconnection: false,
      autoConnect: false,
    });
    const destroy = jest.spyOn(app, 'close');
    let closed: Promise<void> | undefined;

    try {
      const connected = deferred<void>();
      client
        .once('connect', connected.resolve)
        .once('connect_error', connected.reject)
        .connect();
      await connected.promise;

      const sse = await fetch(`${url}/admin/sse/server-status`, {
        signal: AbortSignal.timeout(4_000),
      });
      expect(sse.status).toBe(200);
      const reader = sse.body!.getReader();
      expect((await reader.read()).done).toBe(false);

      const http = fetch(`${url}/work`, { signal: AbortSignal.timeout(4_000) });
      const joined = deferred<unknown>();
      client
        .once('chat:joined', joined.resolve)
        .emit('chat:join', { roomId: 3 });
      await Promise.all([enteredHttp.promise, enteredChat.promise]);

      const terminate = jest.fn<void, [number]>();
      const stop = createShutdownHandler(
        app,
        shutdown,
        () => Promise.resolve(),
        terminate,
      );
      closed = stop('SIGTERM');

      const denied = await fetch(`${url}/work`, {
        signal: AbortSignal.timeout(4_000),
      });
      expect(denied.status).toBe(503);
      expect(denied.headers.get('cache-control')).toBe('no-store');
      expect((await reader.read()).done).toBe(true);
      expect(destroy).not.toHaveBeenCalled();

      const rejected = deferred<Error>();
      rejectedClient.once('connect_error', rejected.resolve).connect();
      await expect(rejected.promise).resolves.toBeInstanceOf(Error);
      const deniedChat = deferred<unknown>();
      client
        .once('exception', deniedChat.resolve)
        .emit('chat:join', { roomId: 4 });
      await expect(deniedChat.promise).resolves.toMatchObject({
        code: 'SERVER_SHUTTING_DOWN',
      });

      existingHttp.resolve('finished');
      expect(await (await http).text()).toBe('finished');
      expect(destroy).not.toHaveBeenCalled();
      existingChat.resolve();
      await expect(joined.promise).resolves.toEqual({ roomId: 3 });
      await closed;
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(join).toHaveBeenCalledTimes(1);
      expect(startHttp).toHaveBeenCalledTimes(1);
      expect(terminate).not.toHaveBeenCalled();
    } finally {
      existingHttp.resolve('finished');
      existingChat.resolve();
      client.disconnect();
      rejectedClient.disconnect();
      await (closed ?? app.close());
    }
  });

  it('does not count a disconnected HTTP response as finished server work', async () => {
    const started = deferred<void>();
    const work = deferred<string>();
    const controller = new AbortController();
    startHttp.mockImplementationOnce(() => {
      started.resolve();
      return work.promise;
    });
    const response = fetch(`${url}/work`, { signal: controller.signal });
    try {
      await started.promise;
      controller.abort();
      await expect(response).rejects.toMatchObject({ name: 'AbortError' });

      shutdown.startDraining();
      let idle = false;
      const pending = shutdown.waitForIdle().then(() => {
        idle = true;
      });
      // Wait for the response's close event, not just the fetch abort.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(idle).toBe(false);

      work.resolve('finished');
      await pending;
    } finally {
      controller.abort();
      work.resolve('finished');
      await app.close();
    }
  });
});
