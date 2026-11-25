import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';

// 콜백 기반 함수를 await로 사용할 수 있게 변환한다.
const execFileAsync = promisify(execFile);

@Injectable()
export class PostAudioProbeService {
  private readonly executable: string;
  private activeProbes = 0;

  constructor(configService: ConfigService) {
    this.executable = configService.get<string>('FFPROBE_PATH', 'ffprobe');
  }

  // 사용자에게 받은 경로가 아니라 서버가 만든 임시 파일 경로만 전달한다.
  async inspect(filePath: string): Promise<unknown> {
    if (!isAbsolute(filePath)) {
      throw new InternalServerErrorException(
        '음성 검사 파일 경로가 올바르지 않습니다.',
      );
    }

    if (this.activeProbes >= POST_AUDIO_LIMITS.maxConcurrentProbes) {
      throw new ServiceUnavailableException(
        '음성 검사 요청이 많습니다. 잠시 후 다시 시도해주세요.',
      );
    }

    this.activeProbes += 1;

    try {
      const { stdout } = await execFileAsync(
        this.executable,
        [
          '-v',
          'error',

          // 네트워크 접근 없이 로컬 파일만 읽는다.
          '-protocol_whitelist',
          'file',

          // m4a가 사용하는 MOV/MP4 계열로 검사 범위를 제한한다.
          '-f',
          'mov',

          // 파일 내부의 외부 트랙 참조를 허용하지 않는다.
          '-enable_drefs',
          '0',

          // 필요한 정보만 JSON으로 출력한다.
          '-show_entries',
          'format=format_name,duration:stream=codec_type,codec_name,profile,duration',
          '-of',
          'json',
          '-i',
          filePath,
        ],
        {
          encoding: 'utf8',
          shell: false,
          timeout: POST_AUDIO_LIMITS.probeTimeoutMs,
          killSignal: 'SIGKILL',
          maxBuffer: 64 * 1024,
        },
      );

      // JSON 구조는 다음 검증 단계에서 확인한다.
      const metadata: unknown = JSON.parse(stdout);
      return metadata;
    } catch (error: unknown) {
      // Error 클래스의 동일성 대신 실제 종료 코드의 형태를 확인한다.
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'number' &&
        Number.isInteger(error.code) &&
        error.code > 0
      ) {
        throw new BadRequestException(
          '지원하지 않거나 검사할 수 없는 음성 파일입니다.',
        );
      }

      // 실행 파일 누락, 시간 초과 등 검사 환경의 문제
      // 원본 오류에는 내부 경로가 포함될 수 있어 그대로 반환하지 않는다.
      throw new ServiceUnavailableException(
        '음성 파일 검사를 완료하지 못했습니다.',
      );
    } finally {
      // 성공·실패·시간 초과 모두 검사 자리를 반환한다.
      this.activeProbes -= 1;
    }
  }
}
