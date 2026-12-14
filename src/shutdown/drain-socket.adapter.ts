import { IoAdapter } from '@nestjs/platform-socket.io';
import type { INestApplication } from '@nestjs/common';
import type { Server, ServerOptions } from 'socket.io';
import type { ShutdownState } from './shutdown-state.service';

export class DrainSocketAdapter extends IoAdapter {
  constructor(
    app: INestApplication,
    private readonly shutdown: ShutdownState,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>) {
    const serverOptions: Partial<ServerOptions> = {
      ...options,
      // Existing transports stay open so in-flight chat events can finish.
      allowRequest: (request, done) => {
        if (this.shutdown.isDraining)
          return done('server shutting down', false);
        if (options?.allowRequest) return options.allowRequest(request, done);
        done(null, true);
      },
    };
    return super.createIOServer(port, serverOptions) as Server;
  }
}
