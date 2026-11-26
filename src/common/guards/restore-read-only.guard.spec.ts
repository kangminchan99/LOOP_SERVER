import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { RESTORE_READ_ONLY_MESSAGE } from '../../config/restore.config';
import { RestoreReadOnlyGuard } from './restore-read-only.guard';

describe('RestoreReadOnlyGuard', () => {
  function createGuard(restoreMode: string | undefined) {
    const config = new ConfigService({ RESTORE_MODE: restoreMode });
    jest.spyOn(config, 'get').mockImplementation((key: string) => {
      return key === 'RESTORE_MODE' ? restoreMode : undefined;
    });
    return new RestoreReadOnlyGuard(config);
  }

  function httpContext(method: string) {
    return new ExecutionContextHost([{ method }]);
  }

  it.each(['GET', 'HEAD', 'OPTIONS'])(
    'allows %s requests while restoring',
    (method) => {
      const guard = createGuard('true');

      expect(guard.canActivate(httpContext(method))).toBe(true);
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE', 'CONNECT'])(
    'rejects %s requests with 503 while restoring',
    (method) => {
      const guard = createGuard('true');

      expect(() => guard.canActivate(httpContext(method))).toThrow(
        new ServiceUnavailableException(RESTORE_READ_ONLY_MESSAGE),
      );

      try {
        guard.canActivate(httpContext(method));
      } catch (error) {
        expect(error).toBeInstanceOf(ServiceUnavailableException);
        if (error instanceof ServiceUnavailableException) {
          expect(error.getStatus()).toBe(503);
        }
      }
    },
  );

  it.each(['false', undefined])(
    'preserves HTTP writes with RESTORE_MODE=%s',
    (restoreMode) => {
      const guard = createGuard(restoreMode);

      for (const method of [
        'GET',
        'HEAD',
        'OPTIONS',
        'POST',
        'PATCH',
        'DELETE',
      ]) {
        expect(guard.canActivate(httpContext(method))).toBe(true);
      }
    },
  );

  it.each(['ws', 'rpc'] as const)(
    'leaves %s protection to its own entry point',
    (type) => {
      const guard = createGuard('true');
      const context = new ExecutionContextHost([]);
      context.setType(type);
      const switchToHttp = jest.spyOn(context, 'switchToHttp');

      expect(guard.canActivate(context)).toBe(true);
      expect(switchToHttp).not.toHaveBeenCalled();
    },
  );
});
