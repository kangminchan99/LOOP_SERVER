import { Logger } from '@nestjs/common';
import { deferred } from '../../test/helpers/deferred';
import { createShutdownHandler } from './graceful-shutdown';
import { ShutdownState } from './shutdown-state.service';

describe('graceful shutdown', () => {
  let shutdown: ShutdownState;
  const close = jest.fn<Promise<void>, []>();
  const closeWorkers = jest.fn<Promise<void>, []>();
  const terminate = jest.fn<void, [number]>();

  beforeEach(() => {
    shutdown = new ShutdownState();
    close.mockReset().mockResolvedValue(undefined);
    closeWorkers.mockReset().mockResolvedValue(undefined);
    terminate.mockClear();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('rejects new work immediately and waits for existing requests and Workers before closing', async () => {
    const releaseRequest = shutdown.tryBeginWork();
    const releaseWorker = deferred<void>();
    closeWorkers.mockReturnValue(releaseWorker.promise);
    const stop = createShutdownHandler(
      { close },
      shutdown,
      closeWorkers,
      terminate,
    );

    const closing = stop('SIGTERM');
    expect(stop('SIGINT')).toBe(closing);
    expect(shutdown.isDraining).toBe(true);
    expect(shutdown.tryBeginWork()).toBeUndefined();

    releaseRequest?.();
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
    expect(closeWorkers).toHaveBeenCalledTimes(1);

    releaseWorker.resolve();
    await closing;
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith();
    expect(terminate).not.toHaveBeenCalled();
  });

  it('does not close dependencies underneath work that exceeds the shutdown budget', async () => {
    jest.useFakeTimers();
    const release = shutdown.tryBeginWork();
    const stop = createShutdownHandler(
      { close },
      shutdown,
      closeWorkers,
      terminate,
    );
    const closing = stop('SIGTERM');

    await jest.advanceTimersByTimeAsync(24_999);
    expect(terminate).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(terminate).toHaveBeenCalledWith(1);

    release?.();
    await closing;
    expect(close).not.toHaveBeenCalled();
  });

  it('exits unsuccessfully when a shutdown step fails', async () => {
    closeWorkers.mockRejectedValueOnce(new Error('worker close failed'));
    const stop = createShutdownHandler(
      { close },
      shutdown,
      closeWorkers,
      terminate,
    );

    await stop('SIGTERM');
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(terminate).toHaveBeenCalledWith(1);
    expect(close).not.toHaveBeenCalled();
  });
});
