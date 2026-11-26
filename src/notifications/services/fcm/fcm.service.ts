import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import type { ServiceAccount } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { getExternalEffectsEnabled } from '../../../config/external-effects.config';

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);

  constructor(private readonly configService: ConfigService) {}

  // 서버 초기화: 허용 여부 확인 → 기존 앱 확인 → 인증 파일로 SDK 초기화.
  onModuleInit(): void {
    // 1. 비활성화 상태에서는 SDK와 인증 파일에 접근하지 않는다.
    if (!getExternalEffectsEnabled(this.configService)) {
      this.logger.warn('외부 작업 비활성화: Firebase 초기화를 건너뜁니다.');
      return;
    }

    // 2. 이미 초기화된 앱은 재사용한다.
    if (getApps().length > 0) {
      return;
    }

    // 3. 허용된 경우에만 서비스 계정 파일 경로를 읽는다.
    const serviceAccountPath = this.configService.getOrThrow<string>(
      'FIREBASE_SERVICE_ACCOUNT_PATH',
    );

    const absolutePath = resolve(process.cwd(), serviceAccountPath);

    // 인증 정보는 로그에 남기지 않고 SDK 초기화에만 사용한다.
    const serviceAccount = JSON.parse(
      readFileSync(absolutePath, 'utf8'),
    ) as ServiceAccount;

    initializeApp({
      credential: cert(serviceAccount),
    });
  }

  // 단일 발송: 허용 여부 확인 → SDK 호출 → messageId 반환.
  async sendToToken(params: {
    token: string;
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<string> {
    this.assertSendingEnabled();

    return getMessaging().send({
      token: params.token,
      notification: {
        title: params.title,
        body: params.body,
      },
      data: params.data,
    });
  }

  // 여러 기기 발송: 허용 여부 확인 → 최대 500개씩 순차 전송.
  async sendToTokens(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<void> {
    this.assertSendingEnabled();

    const chunks = this.chunk(params.tokens, 500);

    for (const tokens of chunks) {
      const messages = tokens.map((token) => ({
        token,
        notification: {
          title: params.title,
          body: params.body,
        },
        data: params.data,
      }));

      await getMessaging().sendEach(messages);
    }
  }

  // 다른 코드에서 SDK를 초기화했더라도 실제 발송은 별도로 차단한다.
  private assertSendingEnabled(): void {
    if (!getExternalEffectsEnabled(this.configService)) {
      throw new ServiceUnavailableException(
        '외부 작업이 비활성화되어 FCM 발송을 차단했습니다.',
      );
    }
  }

  private chunk<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = [];

    for (let i = 0; i < items.length; i += size) {
      chunks.push(items.slice(i, i + size));
    }

    return chunks;
  }
}
