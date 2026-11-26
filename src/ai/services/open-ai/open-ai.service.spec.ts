import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import OpenAI from 'openai';
import { OpenAiService } from './open-ai.service';

// SDK 경계만 대체한다. 실제 API나 환경변수는 사용하지 않는다.
const mockCreate = jest.fn<Promise<unknown>, [unknown]>();
jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    chat: { completions: { create: mockCreate } },
  })),
}));

const mockOpenAI = jest.mocked(OpenAI);
const mockConfigGet = jest.fn<unknown, [string]>();
const mockConfigGetOrThrow = jest.fn<string, [string]>();
const blockedMessage = '외부 작업이 비활성화되어 AI 호출을 차단했습니다.';
const invalidConfigMessage =
  'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.';
const post = { title: '제목', content: '가'.repeat(100) };

describe('OpenAiService', () => {
  let service: OpenAiService;
  let settings: Record<string, unknown>;
  let errorLog: jest.SpyInstance;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockCreate.mockReset();
    mockConfigGetOrThrow.mockReset().mockReturnValue('test-key');
    settings = {
      EXTERNAL_EFFECTS_ENABLED: 'true',
      AI_SUMMARY_ENABLED: 'true',
      OPENAI_MODEL: 'test-model',
    };
    mockConfigGet.mockReset().mockImplementation((key) => settings[key]);
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const module = await Test.createTestingModule({
      providers: [
        OpenAiService,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: mockConfigGetOrThrow,
            get: mockConfigGet,
          },
        },
      ],
    }).compile();
    service = module.get(OpenAiService);
  });

  afterEach(() => jest.restoreAllMocks());

  function expectNoClientAccess(): void {
    expect(mockConfigGetOrThrow).not.toHaveBeenCalled();
    expect(mockConfigGet).not.toHaveBeenCalledWith('OPENAI_API_KEY');
    expect(mockOpenAI).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  }

  it('서비스 생성만으로 API 키를 읽거나 SDK를 초기화하지 않는다', () => {
    expectNoClientAccess();
  });

  it.each([
    { summaryEnabled: 'true', content: post.content },
    { summaryEnabled: 'false', content: post.content },
    { summaryEnabled: 'true', content: '' },
    { summaryEnabled: 'false', content: '' },
  ])(
    '외부 작업 비활성화 시 요약 설정 $summaryEnabled와 무관하게 503으로 차단한다',
    async ({ summaryEnabled, content }) => {
      settings.EXTERNAL_EFFECTS_ENABLED = 'false';
      settings.AI_SUMMARY_ENABLED = summaryEnabled;

      const attempt = service.summarizePost({ title: '제목', content });

      await expect(attempt).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(attempt).rejects.toMatchObject({
        message: blockedMessage,
        status: 503,
      });
      expect(mockConfigGet).not.toHaveBeenCalledWith('AI_SUMMARY_ENABLED');
      expectNoClientAccess();
      expect(errorLog).not.toHaveBeenCalled();
    },
  );

  it('외부 작업 차단은 입력 문자열 접근보다 먼저 검사한다', async () => {
    settings.EXTERNAL_EFFECTS_ENABLED = 'false';
    const trim = jest.fn(() => {
      throw new Error('본문에 접근하면 안 됩니다.');
    });

    await expect(
      service.summarizePost({
        title: { trim } as unknown as string,
        content: { trim } as unknown as string,
      }),
    ).rejects.toThrow(blockedMessage);

    expect(trim).not.toHaveBeenCalled();
    expectNoClientAccess();
  });

  it.each<{ value: unknown }>([
    { value: undefined },
    { value: 'TRUE' },
    { value: ' false ' },
    { value: false },
  ])(
    '잘못된 외부 작업 설정 $value는 조용히 무시하지 않는다',
    async ({ value }) => {
      settings.EXTERNAL_EFFECTS_ENABLED = value;
      settings.AI_SUMMARY_ENABLED = 'false';

      await expect(service.summarizePost(post)).rejects.toThrow(
        invalidConfigMessage,
      );

      expectNoClientAccess();
      expect(errorLog).not.toHaveBeenCalled();
    },
  );

  it('외부 작업 설정 조회 실패를 숨기지 않는다', async () => {
    const failure = new Error('설정 조회 실패');
    mockConfigGet.mockImplementation((key) => {
      if (key === 'EXTERNAL_EFFECTS_ENABLED') {
        throw failure;
      }
      return settings[key];
    });

    await expect(service.summarizePost(post)).rejects.toBe(failure);

    expectNoClientAccess();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([{ value: 'false' }, { value: undefined }, { value: true }])(
    'AI 요약 설정이 문자열 true가 아니면 API 키 없이 생략한다: $value',
    async ({ value }) => {
      settings.AI_SUMMARY_ENABLED = value;

      await expect(service.summarizePost(post)).resolves.toBeNull();

      expectNoClientAccess();
    },
  );

  it.each(['짧은 글', ` ${'가'.repeat(99)} `])(
    '공백 제거 후 100자 미만인 본문은 키 조회 없이 요약하지 않는다',
    async (content) => {
      await expect(
        service.summarizePost({ title: '제목', content }),
      ).resolves.toBeNull();

      expectNoClientAccess();
    },
  );

  it('기존 요청 옵션과 프롬프트를 유지하고 응답 공백을 제거한다', async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: ' 요약문 ' } }],
    });

    await expect(
      service.summarizePost({
        title: ' 제목 ',
        content: ` ${post.content} `,
      }),
    ).resolves.toBe('요약문');

    expect(mockConfigGetOrThrow).toHaveBeenCalledWith('OPENAI_API_KEY');
    expect(mockOpenAI).toHaveBeenCalledWith({ apiKey: 'test-key' });
    expect(mockCreate).toHaveBeenCalledWith({
      model: 'test-model',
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
제목

본문:
${post.content}
`,
        },
      ],
    });
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('모델 설정이 없으면 기존 기본 모델을 사용한다', async () => {
    delete settings.OPENAI_MODEL;
    service = new OpenAiService({
      get: mockConfigGet,
      getOrThrow: mockConfigGetOrThrow,
    } as unknown as ConfigService);
    mockCreate.mockResolvedValue({ choices: [] });

    await expect(service.summarizePost(post)).resolves.toBeNull();

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gpt-4o-mini' }),
    );
  });

  it('활성화 상태의 연속 호출은 지연 생성한 클라이언트를 재사용한다', async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: '요약문' } }],
    });

    await expect(service.summarizePost(post)).resolves.toBe('요약문');
    await expect(service.summarizePost(post)).resolves.toBe('요약문');

    expect(mockOpenAI).toHaveBeenCalledTimes(1);
    expect(mockConfigGetOrThrow).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('이미 생성한 클라이언트가 있어도 외부 작업을 비활성화하면 차단한다', async () => {
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: '요약문' } }],
    });
    await service.summarizePost(post);
    jest.clearAllMocks();
    settings.EXTERNAL_EFFECTS_ENABLED = 'false';

    await expect(service.summarizePost(post)).rejects.toThrow(blockedMessage);

    expectNoClientAccess();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([
    { choices: [] },
    { choices: [{ message: {} }] },
    { choices: [{ message: { content: null } }] },
    { choices: [{ message: { content: '  ' } }] },
  ])('요약 내용이 없는 응답은 null로 처리한다', async (response) => {
    mockCreate.mockResolvedValue(response);

    await expect(service.summarizePost(post)).resolves.toBeNull();

    expect(errorLog).not.toHaveBeenCalled();
  });

  it('외부 API 실패는 null로 처리하고 오류 원문과 인증 정보를 로그에 남기지 않는다', async () => {
    mockCreate.mockRejectedValue(
      Object.assign(new Error('timeout: sk-secret-key'), {
        request: { headers: { authorization: 'Bearer sk-secret-key' } },
        response: { data: '사용자 원문과 민감 정보' },
      }),
    );

    await expect(service.summarizePost(post)).resolves.toBeNull();

    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledWith('OpenAI 게시글 요약 생성 실패');
  });

  it('키 조회 실패도 민감한 오류 원문을 노출하지 않는다', async () => {
    mockConfigGetOrThrow.mockImplementation(() => {
      throw new Error('누락된 키: sk-secret-key');
    });

    await expect(service.summarizePost(post)).resolves.toBeNull();

    expect(mockOpenAI).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledWith('OpenAI 게시글 요약 생성 실패');
  });
});
