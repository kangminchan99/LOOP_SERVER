import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from '@nestjs/common';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { defer, finalize } from 'rxjs';
import {
  isHealthProbe,
  SHUTTING_DOWN,
  ShutdownState,
} from './shutdown-state.service';

export function createShutdownMiddleware(shutdown: ShutdownState) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (isHealthProbe(request)) return next();

    const release = shutdown.tryBeginWork();
    if (!release) {
      response.set({ 'Cache-Control': 'no-store', Connection: 'close' });
      response.status(503).json(SHUTTING_DOWN);
      return;
    }

    // Wait for existing HTTP responses to flush or their connections to close.
    const done = () => {
      response.off('finish', done);
      response.off('close', done);
      release();
    };
    response.once('finish', done).once('close', done);
    next();
  };
}

@Injectable()
export class ShutdownHttpInterceptor implements NestInterceptor<unknown> {
  constructor(private readonly shutdown: ShutdownState) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>) {
    if (
      context.getType() !== 'http' ||
      isHealthProbe(context.switchToHttp().getRequest<Request>())
    ) {
      return next.handle();
    }

    // A client disconnect can close the response before the server's work ends.
    return defer(() => {
      const release = this.shutdown.tryBeginWork();
      if (!release) throw new ServiceUnavailableException(SHUTTING_DOWN);

      return defer(() => next.handle()).pipe(finalize(release));
    });
  }
}
