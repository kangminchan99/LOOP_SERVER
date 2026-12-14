import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module';
import { ShutdownModule } from '../shutdown/shutdown.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  imports: [CacheModule, ShutdownModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
