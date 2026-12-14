import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { WsException } from '@nestjs/websockets';
import { Server } from 'socket.io';
import { RESTORE_READ_ONLY_MESSAGE } from '../../config/restore.config';
import { ShutdownState } from '../../shutdown/shutdown-state.service';
import { ChatMessageResponseDto } from '../dto/chat-message-response.dto';
import { SendChatMessageDto } from '../dto/send-chat-message.dto';
import { ChatMessage, ChatMessageType } from '../entities/chat-message.entity';
import { ChatMessagesService } from '../services/chat-messages.service';
import { ChatGateway } from './chat.gateway';

type AuthenticatedSocket = Parameters<ChatGateway['handleSendMessage']>[0];

describe('ChatGateway restore protection', () => {
  const body: SendChatMessageDto = { roomId: 3, content: '안녕하세요' };

  async function createGateway(restoreMode: string | undefined) {
    const createMessage = jest.fn<
      Promise<ChatMessage>,
      [number, SendChatMessageDto]
    >();
    const assertActiveParticipant = jest
      .fn<Promise<void>, [number, number]>()
      .mockResolvedValue(undefined);
    const verify = jest.fn(() => ({ sub: 7, type: 'access' }));
    const get = jest.fn((key: string) => {
      return key === 'RESTORE_MODE' ? restoreMode : undefined;
    });
    const getOrThrow = jest.fn((key: string) => {
      if (key === 'JWT_SECRET') return 'test-jwt-secret';
      throw new Error(`Unexpected config key: ${key}`);
    });

    const module = await Test.createTestingModule({
      providers: [
        ChatGateway,
        ShutdownState,
        {
          provide: ChatMessagesService,
          useValue: { createMessage, assertActiveParticipant },
        },
        { provide: JwtService, useValue: { verify } },
        { provide: ConfigService, useValue: { get, getOrThrow } },
      ],
    }).compile();

    const gateway = module.get(ChatGateway);
    const emit = jest.fn<void, [string, ChatMessageResponseDto]>();
    const to = jest.fn(() => ({ emit }));
    gateway.server = { to } as unknown as Server;

    return {
      gateway,
      shutdown: module.get(ShutdownState),
      createMessage,
      assertActiveParticipant,
      verify,
      getOrThrow,
      emit,
      to,
    };
  }

  function createClient(userId: number | undefined = 7) {
    const join = jest
      .fn<Promise<void>, [string]>()
      .mockResolvedValue(undefined);
    const disconnect = jest.fn();
    const client = {
      data: { userId },
      handshake: { auth: { token: 'access-token' } },
      join,
      disconnect,
    } as unknown as AuthenticatedSocket;
    return { client, join, disconnect };
  }

  it.each([7, undefined])(
    'rejects chat:send before auth, DB access and broadcast while restoring (userId=%s)',
    async (userId) => {
      const { gateway, createMessage, assertActiveParticipant, emit, to } =
        await createGateway('true');
      const { client } = createClient();
      client.data.userId = userId;

      const error: unknown = await gateway
        .handleSendMessage(client, body)
        .catch((error: unknown) => error);

      expect(error).toBeInstanceOf(WsException);
      if (!(error instanceof WsException)) {
        throw new Error('Expected a WebSocket restore rejection.');
      }
      expect(error.getError()).toEqual({
        code: 'RESTORE_READ_ONLY',
        message: RESTORE_READ_ONLY_MESSAGE,
      });
      expect(createMessage).not.toHaveBeenCalled();
      expect(assertActiveParticipant).not.toHaveBeenCalled();
      expect(to).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    },
  );

  it('keeps JWT authentication and authenticated room joins available while restoring', async () => {
    const {
      gateway,
      verify,
      getOrThrow,
      assertActiveParticipant,
      createMessage,
      emit,
    } = await createGateway('true');
    const { client, join, disconnect } = createClient();
    delete client.data.userId;

    gateway.handleConnection(client);
    const joined = await gateway.handleJoinRoom(client, { roomId: 3 });

    expect(verify).toHaveBeenCalledWith('access-token', {
      secret: 'test-jwt-secret',
    });
    expect(getOrThrow).toHaveBeenCalledWith('JWT_SECRET');
    expect(disconnect).not.toHaveBeenCalled();
    expect(client.data.userId).toBe(7);
    expect(assertActiveParticipant).toHaveBeenCalledWith(7, 3);
    expect(join).toHaveBeenCalledWith('chat-room:3');
    expect(joined).toEqual({ event: 'chat:joined', data: { roomId: 3 } });
    expect(createMessage).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('still rejects unauthenticated room joins while restoring', async () => {
    const { gateway, assertActiveParticipant } = await createGateway('true');
    const { client, join } = createClient();
    delete client.data.userId;

    await expect(gateway.handleJoinRoom(client, { roomId: 3 })).rejects.toThrow(
      '인증되지 않은 소켓입니다.',
    );
    expect(assertActiveParticipant).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
  });

  it.each(['false', undefined])(
    'preserves message persistence and broadcast with RESTORE_MODE=%s',
    async (restoreMode) => {
      const { gateway, createMessage, to, emit } =
        await createGateway(restoreMode);
      const { client } = createClient();
      const message = Object.assign(new ChatMessage(), {
        id: 12,
        roomId: 3,
        senderId: 7,
        sender: null,
        content: body.content,
        type: ChatMessageType.TEXT,
        deletedAt: null,
        createdAt: new Date('2026-11-26T00:00:00.000Z'),
      });
      createMessage.mockResolvedValue(message);

      const sent = await gateway.handleSendMessage(client, body);

      const response = ChatMessageResponseDto.fromEntity(message);
      expect(createMessage).toHaveBeenCalledWith(7, body);
      expect(to).toHaveBeenCalledWith('chat-room:3');
      expect(emit).toHaveBeenCalledWith('chat:message', response);
      expect(sent).toEqual({ event: 'chat:sent', data: response });
    },
  );

  it('keeps the existing authentication requirement outside restore mode', async () => {
    const { gateway, createMessage, emit } = await createGateway('false');
    const { client } = createClient();
    delete client.data.userId;

    await expect(gateway.handleSendMessage(client, body)).rejects.toThrow(
      '인증되지 않은 소켓입니다.',
    );
    expect(createMessage).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});
