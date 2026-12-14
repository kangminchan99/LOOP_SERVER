import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ShutdownState } from '../shutdown/shutdown-state.service';
import { HealthService } from './health.service';

@ApiExcludeController()
@SkipThrottle()
@Controller()
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
    private readonly shutdown: ShutdownState,
  ) {}

  @Get('livez')
  @Header('Cache-Control', 'no-store')
  live() {
    return { status: 'alive' };
  }

  @Get('readyz')
  @Header('Cache-Control', 'no-store')
  async ready() {
    if (
      this.shutdown.isDraining ||
      !(await this.healthService.isReady()) ||
      this.shutdown.isDraining
    ) {
      throw new ServiceUnavailableException({ status: 'not_ready' });
    }

    return { status: 'ready' };
  }
}
