import { Injectable } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { firstValueFrom, ReplaySubject, Subject } from 'rxjs';

export const SHUTTING_DOWN = { status: 'shutting_down' } as const;

export function isHealthProbe(request: IncomingMessage): boolean {
  const path = request.url?.split('?', 1)[0];
  return (
    (request.method === 'GET' || request.method === 'HEAD') &&
    (path === '/livez' || path === '/readyz')
  );
}

@Injectable()
export class ShutdownState {
  private draining = false;
  private active = 0;
  private readonly drainStarted = new ReplaySubject<void>(1);
  private readonly becameIdle = new Subject<void>();
  readonly draining$ = this.drainStarted.asObservable();

  get isDraining(): boolean {
    return this.draining;
  }

  startDraining(): void {
    if (this.draining) return;
    this.draining = true;
    this.drainStarted.next();
    this.drainStarted.complete();
  }

  tryBeginWork(): (() => void) | undefined {
    if (this.draining) return undefined;
    this.active++;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.active === 0) this.becameIdle.next();
    };
  }

  async waitForIdle(): Promise<void> {
    if (this.active > 0) await firstValueFrom(this.becameIdle);
  }
}
