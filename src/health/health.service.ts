import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CacheService } from '../cache/cache.service';

const READINESS_TIMEOUT_MS = 1_000;

@Injectable()
export class HealthService {
  private pendingCheck?: Promise<boolean>;

  constructor(
    private readonly dataSource: DataSource,
    private readonly cache: CacheService,
  ) {}

  isReady(): Promise<boolean> {
    if (this.pendingCheck) return this.pendingCheck;

    const checks = Promise.allSettled([
      this.checkDatabase(),
      this.cache.pingForReadiness(),
    ]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), READINESS_TIMEOUT_MS);
    });

    this.pendingCheck = Promise.race([
      checks.then((results) =>
        results.every(
          (result) => result.status === 'fulfilled' && result.value,
        ),
      ),
      timeout,
    ]);

    // 응답이 시간 초과되어도 실제 I/O가 끝날 때까지 후속 검사와 공유한다.
    void checks.then(() => {
      clearTimeout(timer);
      this.pendingCheck = undefined;
    });

    return this.pendingCheck;
  }

  private async checkDatabase(): Promise<boolean> {
    if (!this.dataSource.isInitialized) return false;

    await this.dataSource.query('SELECT 1');
    return true;
  }
}
