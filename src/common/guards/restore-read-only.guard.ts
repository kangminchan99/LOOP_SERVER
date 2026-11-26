import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  getRestoreMode,
  RESTORE_READ_ONLY_MESSAGE,
} from '../../config/restore.config';

@Injectable()
export class RestoreReadOnlyGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    // WebSocket 쓰기는 Gateway에서 별도로 차단한다.
    if (context.getType() !== 'http' || !getRestoreMode(this.configService)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ method: string }>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) {
      return true;
    }

    throw new ServiceUnavailableException(RESTORE_READ_ONLY_MESSAGE);
  }
}
