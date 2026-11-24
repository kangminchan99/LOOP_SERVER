import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';
import { validatePostAudioMetadata } from '../validators/post-audio-metadata.validator';
import { PostAudioProbeService } from './post-audio-probe.service';

export type ValidatedPostAudio = {
  durationMs: number;
  sizeBytes: number;
};

@Injectable()
export class PostAudioValidationService {
  private readonly logger = new Logger(PostAudioValidationService.name);
  private activeValidations = 0;

  constructor(private readonly probeService: PostAudioProbeService) {}

  async validate(buffer: Buffer): Promise<ValidatedPostAudio> {
    // 1. 클라이언트가 주장하는 크기가 아니라 실제 바이트 수를 확인한다.
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new BadRequestException('음성 파일이 비어 있습니다.');
    }

    if (buffer.length > POST_AUDIO_LIMITS.maxSizeBytes) {
      throw new PayloadTooLargeException(
        '음성 파일은 최대 2MiB까지 업로드할 수 있습니다.',
      );
    }

    // 2. 임시 파일 생성부터 정리까지의 동시 작업 수도 제한한다.
    if (this.activeValidations >= POST_AUDIO_LIMITS.maxConcurrentProbes) {
      throw new ServiceUnavailableException(
        '음성 검사 요청이 많습니다. 잠시 후 다시 시도해주세요.',
      );
    }

    this.activeValidations += 1;
    let directory: string | undefined;

    try {
      // 3. 요청마다 별도의 임시 폴더를 만든다.
      directory = await mkdtemp(join(tmpdir(), 'loop-post-audio-'));

      // 사용자 파일명이나 사용자에게 받은 경로는 사용하지 않는다.
      const filePath = join(directory, 'recording.m4a');

      await writeFile(filePath, buffer, {
        flag: 'wx',
        mode: 0o600,
      });

      // 4. 실제 파일 정보를 읽고 허용 조건을 검사한다.
      const metadata = await this.probeService.inspect(filePath);
      const validated = validatePostAudioMetadata(metadata);

      return {
        durationMs: validated.durationMs,
        sizeBytes: buffer.length,
      };
    } catch (error: unknown) {
      // 검증 실패 등 기존 HTTP 오류는 유지한다.
      if (error instanceof HttpException) {
        throw error;
      }

      // 디스크 오류 등의 내부 정보는 응답에 노출하지 않는다.
      throw new ServiceUnavailableException(
        '음성 파일 검사를 준비하지 못했습니다.',
      );
    } finally {
      // 5. 성공·실패와 관계없이 이번 요청의 임시 폴더를 정리한다.
      try {
        if (directory !== undefined) {
          await rm(directory, {
            recursive: true,
            force: true,
          });
        }
      } catch {
        this.logger.warn('음성 검사 임시 파일 정리에 실패했습니다.');
      } finally {
        this.activeValidations -= 1;
      }
    }
  }
}
