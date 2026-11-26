import { BullRegistrar } from '@nestjs/bullmq';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getWorkersEnabled } from '../../config/worker.config';

@Injectable()
export class WorkerStartupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkerStartupService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly bullRegistrar: BullRegistrar,
  ) {}

  // 모듈 초기화가 끝난 뒤 NestJS가 호출한다.
  onApplicationBootstrap(): void {
    if (!getWorkersEnabled(this.configService)) {
      this.logger.warn('이 프로세스의 BullMQ Worker 실행을 비활성화했습니다.');
      return;
    }

    // 등록된 Processor를 찾아 Worker를 생성한다.
    this.bullRegistrar.register();
  }
}
