import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { createRedisConnectionOptions } from '../config/redis.config';
import { getRestoreMode } from '../config/restore.config';

@Injectable()
export class CacheService implements OnModuleDestroy {
  // Redis 서버와 통신하는 클라이언트 객체
  // get, set, del 같은 Redis 명령을 실행할 때 사용한다.
  private readonly redis: Redis | null;

  constructor(private readonly config: ConfigService) {
    // 복원 DB 조회는 캐시를 우회하고 Redis 연결·쓰기 자체를 피한다.
    if (getRestoreMode(this.config)) {
      this.redis = null;
      return;
    }
    // maxRetriesPerRequest는 Redis 장애 시 요청을 너무 오래 붙잡지 않도록 제한한다.
    this.redis = new Redis({
      ...createRedisConnectionOptions(this.config),
      maxRetriesPerRequest: 2,
    });
  }

  async pingForReadiness(): Promise<boolean> {
    // 복원 검증에서는 Redis를 의도적으로 사용하지 않는다.
    if (!this.redis) return true;
    // 연결 중인 Redis의 대기열에는 검사 명령을 쌓지 않는다.
    if (this.redis.status !== 'ready') return false;

    return (await this.redis.ping()) === 'PONG';
  }

  // Redis에 저장된 JSON 문자열을 꺼내 객체로 변환한다.
  // 캐시가 없으면 null을 반환한다.
  async getJson<T>(key: string): Promise<T | null> {
    if (!this.redis) return null;
    const value = await this.redis.get(key);

    if (!value) {
      return null;
    }

    return JSON.parse(value) as T;
  }

  // 객체를 JSON 문자열로 변환해서 Redis에 저장한다.
  // ttlSeconds가 지나면 Redis에서 자동으로 삭제된다.
  async setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (!this.redis) return;
    await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  // 특정 패턴에 해당하는 캐시 키들을 찾아 삭제한다.
  // 예: posts:list:* 로 게시글 목록 캐시를 한 번에 무효화할 수 있다.
  async deleteByPattern(pattern: string): Promise<void> {
    if (!this.redis) return;
    // KEYS 명령은 키가 많을 때 Redis를 멈추게 할 수 있으므로,
    // SCAN 기반 stream으로 조금씩 순회한다.
    const stream = this.redis.scanStream({
      match: pattern,
      count: 100,
    });

    for await (const keys of stream) {
      const redisKeys = keys as string[];

      if (redisKeys.length > 0) {
        await this.redis.del(...redisKeys);
      }
    }
  }

  // Nest 애플리케이션이 종료될 때 Redis 연결을 정상적으로 닫는다.
  async onModuleDestroy(): Promise<void> {
    if (!this.redis) return;
    await this.redis.quit();
  }
}
