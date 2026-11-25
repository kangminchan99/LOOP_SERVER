import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Readable } from 'node:stream';
import type { PostAudioUploadResponseDto } from '../../dto/post-audio-upload-response.dto';
import { PostAudioUploadService } from '../../services/post-audio-upload.service';
import { UploadService } from '../../services/upload/upload.service';
import { UploadController } from './upload.controller';

describe('UploadController', () => {
  let controller: UploadController;

  const ownerId = 1;
  const buffer = Buffer.from('fake file bytes');

  const response: PostAudioUploadResponseDto = {
    audioAttachmentId: '77f552b2-12cb-49ea-8c48-a79ca73bb659',
    durationMs: 5000,
    sizeBytes: buffer.length,
    expiresAt: '2026-11-25T04:30:00.000Z',
  };

  const audioService: jest.Mocked<Pick<PostAudioUploadService, 'upload'>> = {
    upload: jest.fn(),
  };

  const profileService: jest.Mocked<Pick<UploadService, 'uploadProfileImage'>> =
    {
      uploadProfileImage: jest.fn(),
    };

  // 실제 업로드 없이 Controller에 전달할 파일 객체를 만든다.
  function createFile(
    fieldname: 'audio' | 'image' = 'audio',
  ): Express.Multer.File {
    return {
      fieldname,
      originalname: fieldname === 'audio' ? 'test.m4a' : 'test.jpg',
      encoding: '7bit',
      mimetype: fieldname === 'audio' ? 'audio/mp4' : 'image/jpeg',
      buffer,
      size: buffer.length,
      stream: Readable.from([buffer]),
      destination: '',
      filename: '',
      path: '',
    };
  }

  beforeEach(async () => {
    audioService.upload.mockReset();
    profileService.uploadProfileImage.mockReset();
    audioService.upload.mockResolvedValue(response);

    const module = await Test.createTestingModule({
      controllers: [UploadController],
      providers: [
        {
          provide: UploadService,
          useValue: profileService,
        },
        {
          provide: PostAudioUploadService,
          useValue: audioService,
        },
      ],
    }).compile();

    controller = module.get(UploadController);
  });

  it('Controller가 생성된다', () => {
    expect(controller).toBeDefined();
  });

  it('사용자 ID와 파일 바이트를 전달하고 업로드 응답을 반환한다', async () => {
    await expect(
      controller.uploadPostAudio(ownerId, createFile()),
    ).resolves.toEqual(response);

    expect(audioService.upload).toHaveBeenCalledTimes(1);
    expect(audioService.upload).toHaveBeenCalledWith(ownerId, buffer);
  });

  it('음성 파일이 없으면 Service를 호출하지 않는다', () => {
    // 현재 메서드는 파일 누락 시 Promise 반환 전에 예외를 던진다.
    expect(() => controller.uploadPostAudio(ownerId)).toThrow(
      BadRequestException,
    );

    expect(audioService.upload).not.toHaveBeenCalled();
  });

  it('업로드 Service의 오류를 그대로 전달한다', async () => {
    const failure = new ServiceUnavailableException('업로드 실패');
    audioService.upload.mockRejectedValueOnce(failure);

    await expect(
      controller.uploadPostAudio(ownerId, createFile()),
    ).rejects.toBe(failure);
  });

  it('기존 프로필 이미지 업로드도 정상적으로 연결된다', async () => {
    const file = createFile('image');
    const signedUrl = 'https://example.com/profile.webp';

    profileService.uploadProfileImage.mockResolvedValue({
      key: 'profiles/test.webp',
      signedUrl,
    });

    await expect(controller.uploadProfileImage(ownerId, file)).resolves.toEqual(
      {
        profileImageUrl: signedUrl,
      },
    );

    expect(profileService.uploadProfileImage).toHaveBeenCalledWith(
      ownerId,
      file,
    );
    expect(audioService.upload).not.toHaveBeenCalled();
  });
});
