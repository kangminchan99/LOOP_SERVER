import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { getExternalEffectsEnabled } from '../../../config/external-effects.config';

@Injectable()
export class OpenAiService {
  private readonly logger = new Logger(OpenAiService.name);
  private client?: OpenAI;
  private readonly model: string;

  constructor(private readonly configService: ConfigService) {
    this.model =
      this.configService.get<string>('OPENAI_MODEL') ?? 'gpt-4o-mini';
  }

  async summarizePost(params: {
    title: string;
    content: string;
  }): Promise<string | null> {
    // 복원 모드의 차단은 요약 생략이나 API 오류와 구분한다.
    if (!getExternalEffectsEnabled(this.configService)) {
      throw new ServiceUnavailableException(
        '외부 작업이 비활성화되어 AI 호출을 차단했습니다.',
      );
    }

    const enabled =
      this.configService.get<string>('AI_SUMMARY_ENABLED') === 'true';

    if (!enabled) {
      return null;
    }

    const title = params.title.trim();
    const content = params.content.trim();

    if (content.length < 100) {
      return null;
    }

    try {
      const response = await this.getClient().chat.completions.create({
        model: this.model,
        temperature: 0.2,
        max_tokens: 200,
        messages: [
          {
            role: 'system',
            content:
              '너는 커뮤니티 게시글을 요약하는 도우미다. 한국어로만 답변하고, 원문에 없는 내용을 추가하지 않는다.',
          },
          {
            role: 'user',
            content: `
아래 게시글을 2문장 이내로 요약해줘.

규칙:
- 한국어로 작성
- 2문장 이내
- 과장 금지
- 원문에 없는 내용 추가 금지
- 개인정보가 있으면 그대로 반복하지 않기
- 요약문만 반환

제목:
${title}

본문:
${content}
`,
          },
        ],
      });

      const summary = response.choices[0]?.message?.content?.trim();

      if (!summary) {
        return null;
      }

      return summary;
    } catch {
      // SDK 오류의 요청·응답 원문과 인증 정보는 로그에 남기지 않는다.
      this.logger.error('OpenAI 게시글 요약 생성 실패');
      return null;
    }
  }

  private getClient(): OpenAI {
    if (!this.client) {
      this.client = new OpenAI({
        apiKey: this.configService.getOrThrow<string>('OPENAI_API_KEY'),
      });
    }

    return this.client;
  }
}
