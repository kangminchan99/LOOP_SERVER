import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import type { App, Credential } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { Messaging } from 'firebase-admin/messaging';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { FcmService } from './fcm.service';

jest.mock('firebase-admin/app', () => ({
  cert: jest.fn(),
  getApps: jest.fn(),
  initializeApp: jest.fn(),
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(),
}));
jest.mock('fs', () => ({
  ...jest.requireActual<typeof import('fs')>('fs'),
  readFileSync: jest.fn(),
}));

const mockCert = jest.mocked(cert);
const mockGetApps = jest.mocked(getApps);
const mockInitializeApp = jest.mocked(initializeApp);
const mockGetMessaging = jest.mocked(getMessaging);
const mockReadFileSync = jest.mocked(readFileSync);
const mockSend = jest.fn<
  ReturnType<Messaging['send']>,
  Parameters<Messaging['send']>
>();
const mockSendEach = jest.fn<
  ReturnType<Messaging['sendEach']>,
  Parameters<Messaging['sendEach']>
>();
const mockConfigGet = jest.fn<unknown, [string]>();
const mockConfigGetOrThrow = jest.fn<string, [string]>();
const firebaseApp: App = { name: '[DEFAULT]', options: {} };
const credential: Credential = {
  getAccessToken: jest.fn<ReturnType<Credential['getAccessToken']>, []>(),
};
const serviceAccount = {
  projectId: 'test-project',
  clientEmail: 'firebase@test.invalid',
  privateKey: 'not-a-real-private-key',
};
const blockedMessage = '외부 작업이 비활성화되어 FCM 발송을 차단했습니다.';
const invalidConfigMessage =
  'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.';

describe('FcmService', () => {
  let service: FcmService;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    jest.resetAllMocks();
    mockConfigGet.mockReset().mockReturnValue('true');
    mockConfigGetOrThrow.mockReturnValue('test/firebase-service-account.json');
    mockGetApps.mockReturnValue([]);
    mockCert.mockReturnValue(credential);
    mockInitializeApp.mockReturnValue(firebaseApp);
    mockReadFileSync.mockReturnValue(JSON.stringify(serviceAccount));
    mockGetMessaging.mockReturnValue({
      send: mockSend,
      sendEach: mockSendEach,
    } as unknown as Messaging);
    mockSend.mockResolvedValue('message-id');
    mockSendEach.mockResolvedValue({
      responses: [],
      successCount: 0,
      failureCount: 0,
    });
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

    // compile은 초기화 훅을 실행하지 않는다. SDK와 파일 접근도 모두 모킹한다.
    const module = await Test.createTestingModule({
      providers: [
        FcmService,
        {
          provide: ConfigService,
          useValue: {
            get: mockConfigGet,
            getOrThrow: mockConfigGetOrThrow,
          },
        },
      ],
    }).compile();
    service = module.get(FcmService);
  });

  afterEach(() => jest.restoreAllMocks());

  function expectNoInitialization(): void {
    expect(mockConfigGetOrThrow).not.toHaveBeenCalled();
    expect(mockReadFileSync).not.toHaveBeenCalled();
    expect(mockCert).not.toHaveBeenCalled();
    expect(mockInitializeApp).not.toHaveBeenCalled();
  }

  function expectNoSending(): void {
    expect(mockGetMessaging).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockSendEach).not.toHaveBeenCalled();
  }

  describe('초기화', () => {
    it.each([
      { label: '기존 앱이 없어도', apps: [] },
      { label: '이미 초기화된 앱이 있어도', apps: [firebaseApp] },
    ])(
      '$label 비활성화 상태면 SDK와 인증 파일에 접근하지 않는다',
      ({ apps }) => {
        mockConfigGet.mockReturnValue('false');
        mockGetApps.mockReturnValue(apps);

        service.onModuleInit();

        expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
        expect(mockConfigGet).toHaveBeenCalledTimes(1);
        expect(mockGetApps).not.toHaveBeenCalled();
        expectNoInitialization();
        expectNoSending();
        expect(warn).toHaveBeenCalledWith(
          '외부 작업 비활성화: Firebase 초기화를 건너뜁니다.',
        );
        expect(warn).toHaveBeenCalledTimes(1);
      },
    );

    it('활성화 상태에서 기존 앱을 재사용하고 인증 파일은 읽지 않는다', () => {
      mockGetApps.mockReturnValue([firebaseApp]);

      service.onModuleInit();

      expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
      expect(mockGetApps).toHaveBeenCalledTimes(1);
      expectNoInitialization();
      expectNoSending();
      expect(warn).not.toHaveBeenCalled();
    });

    it('활성화 상태에서 모킹된 인증 파일로 새 앱을 초기화한다', () => {
      service.onModuleInit();

      expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
      expect(mockGetApps).toHaveBeenCalledTimes(1);
      expect(mockConfigGetOrThrow).toHaveBeenCalledWith(
        'FIREBASE_SERVICE_ACCOUNT_PATH',
      );
      expect(mockConfigGetOrThrow).toHaveBeenCalledTimes(1);
      expect(mockReadFileSync).toHaveBeenCalledWith(
        resolve(process.cwd(), 'test/firebase-service-account.json'),
        'utf8',
      );
      expect(mockReadFileSync).toHaveBeenCalledTimes(1);
      expect(mockCert).toHaveBeenCalledWith(serviceAccount);
      expect(mockCert).toHaveBeenCalledTimes(1);
      expect(mockInitializeApp).toHaveBeenCalledWith({ credential });
      expect(mockInitializeApp).toHaveBeenCalledTimes(1);
      expectNoSending();
      expect(warn).not.toHaveBeenCalled();
    });

    it.each<{ value: unknown }>([
      { value: undefined },
      { value: 'TRUE' },
      { value: false },
    ])(
      '누락되거나 잘못된 설정 $value는 SDK 접근 전에 거절한다',
      ({ value }) => {
        mockConfigGet.mockReturnValue(value);
        mockGetApps.mockReturnValue([firebaseApp]);

        expect(() => service.onModuleInit()).toThrow(invalidConfigMessage);

        expect(mockGetApps).not.toHaveBeenCalled();
        expectNoInitialization();
        expectNoSending();
        expect(warn).not.toHaveBeenCalled();
      },
    );

    it('설정 조회 오류를 숨기지 않고 SDK 접근을 차단한다', () => {
      const failure = new Error('설정 조회 실패');
      mockConfigGet.mockImplementation(() => {
        throw failure;
      });

      expect(() => service.onModuleInit()).toThrow(failure);

      expect(mockGetApps).not.toHaveBeenCalled();
      expectNoInitialization();
      expectNoSending();
    });

    it('활성화 상태에서 인증 파일 경로 조회 오류를 숨기지 않는다', () => {
      const failure = new Error('인증 파일 경로 누락');
      mockConfigGetOrThrow.mockImplementation(() => {
        throw failure;
      });

      expect(() => service.onModuleInit()).toThrow(failure);

      expect(mockReadFileSync).not.toHaveBeenCalled();
      expect(mockCert).not.toHaveBeenCalled();
      expect(mockInitializeApp).not.toHaveBeenCalled();
      expectNoSending();
    });
  });

  describe('발송 차단', () => {
    const sendingCases = [
      {
        label: '단일 기기',
        send: (target: FcmService) =>
          target.sendToToken({ token: 'token', title: '제목', body: '내용' }),
      },
      {
        label: '여러 기기',
        send: (target: FcmService) =>
          target.sendToTokens({
            tokens: ['token'],
            title: '제목',
            body: '내용',
          }),
      },
      {
        label: '빈 토큰 목록',
        send: (target: FcmService) =>
          target.sendToTokens({ tokens: [], title: '제목', body: '내용' }),
      },
    ];

    it.each(sendingCases)(
      '비활성화 상태에서는 $label 발송을 503 오류로 차단한다',
      async ({ send }) => {
        mockConfigGet.mockReturnValue('false');
        mockGetApps.mockReturnValue([firebaseApp]);

        const sending = send(service);
        await expect(sending).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
        await expect(sending).rejects.toMatchObject({
          message: blockedMessage,
          status: 503,
        });

        expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
        expect(mockConfigGet).toHaveBeenCalledTimes(1);
        expect(mockGetApps).not.toHaveBeenCalled();
        expectNoInitialization();
        expectNoSending();
      },
    );

    describe.each<{ value: unknown }>([
      { value: undefined },
      { value: 'TRUE' },
      { value: false },
    ])('누락되거나 잘못된 설정 $value', ({ value }) => {
      it.each(sendingCases)(
        '$label 발송을 SDK 접근 전에 거절한다',
        async ({ send }) => {
          mockConfigGet.mockReturnValue(value);

          await expect(send(service)).rejects.toThrow(invalidConfigMessage);

          expect(mockGetApps).not.toHaveBeenCalled();
          expectNoInitialization();
          expectNoSending();
        },
      );
    });

    it('초기화 후 설정이 비활성화되면 발송 시점에 다시 차단한다', async () => {
      mockGetApps.mockReturnValue([firebaseApp]);
      service.onModuleInit();
      mockConfigGet.mockReturnValue('false');

      await expect(
        service.sendToToken({ token: 'token', title: '제목', body: '내용' }),
      ).rejects.toThrow(new ServiceUnavailableException(blockedMessage));

      expect(mockConfigGet).toHaveBeenCalledTimes(2);
      expectNoSending();
    });
  });

  it('단일 기기 메시지를 SDK에 전달한다', async () => {
    await expect(
      service.sendToToken({
        token: 'token',
        title: '제목',
        body: '내용',
        data: { postId: '1' },
      }),
    ).resolves.toBe('message-id');
    expect(mockSend).toHaveBeenCalledWith({
      token: 'token',
      notification: { title: '제목', body: '내용' },
      data: { postId: '1' },
    });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockGetMessaging).toHaveBeenCalledTimes(1);
    expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
  });

  it('빈 토큰 목록이면 전송하지 않는다', async () => {
    await service.sendToTokens({ tokens: [], title: '제목', body: '내용' });

    expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
    expectNoSending();
  });

  it('여러 기기 메시지와 데이터를 SDK에 전달한다', async () => {
    await expect(
      service.sendToTokens({
        tokens: ['token-1', 'token-2'],
        title: '제목',
        body: '내용',
        data: { postId: '1' },
      }),
    ).resolves.toBeUndefined();

    expect(mockSendEach).toHaveBeenCalledWith([
      {
        token: 'token-1',
        notification: { title: '제목', body: '내용' },
        data: { postId: '1' },
      },
      {
        token: 'token-2',
        notification: { title: '제목', body: '내용' },
        data: { postId: '1' },
      },
    ]);
    expect(mockSendEach).toHaveBeenCalledTimes(1);
    expect(mockGetMessaging).toHaveBeenCalledTimes(1);
    expect(mockConfigGet).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
  });

  it('501개 기기는 500개와 1개로 나누어 보낸다', async () => {
    await service.sendToTokens({
      tokens: Array.from({ length: 501 }, (_, i) => String(i)),
      title: '제목',
      body: '내용',
    });
    expect(mockSendEach).toHaveBeenCalledTimes(2);
    expect(mockSendEach).toHaveBeenNthCalledWith(
      1,
      Array.from({ length: 500 }, (_, i) => ({
        token: String(i),
        notification: { title: '제목', body: '내용' },
        data: undefined,
      })),
    );
    expect(mockSendEach).toHaveBeenNthCalledWith(2, [
      {
        token: '500',
        notification: { title: '제목', body: '내용' },
        data: undefined,
      },
    ]);
    expect(mockGetMessaging).toHaveBeenCalledTimes(2);
    expect(mockConfigGet).toHaveBeenCalledTimes(1);
  });

  it('단일 기기 SDK 발송 오류를 호출자에게 전달한다', async () => {
    const failure = new Error('FCM 단일 발송 실패');
    mockSend.mockRejectedValue(failure);

    await expect(
      service.sendToToken({ token: 'token', title: '제목', body: '내용' }),
    ).rejects.toBe(failure);

    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('일괄 SDK 발송 오류를 전달하고 다음 묶음을 발송하지 않는다', async () => {
    const failure = new Error('FCM 일괄 발송 실패');
    mockSendEach.mockRejectedValueOnce(failure);

    await expect(
      service.sendToTokens({
        tokens: Array.from({ length: 501 }, (_, index) => String(index)),
        title: '제목',
        body: '내용',
      }),
    ).rejects.toBe(failure);

    expect(mockSendEach).toHaveBeenCalledTimes(1);
    expect(mockGetMessaging).toHaveBeenCalledTimes(1);
  });
});
