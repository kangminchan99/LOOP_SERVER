import { BadRequestException } from '@nestjs/common';
import { POST_AUDIO_LIMITS } from '../constants/post-audio.constants';

export type ValidatedPostAudioMetadata = {
  durationMs: number;
};

// unknown 값의 속성에 접근하기 전에 객체인지 확인한다.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ffprobe의 초 단위 문자열을 밀리초로 변환한다.
function readDurationMs(value: unknown): number {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BadRequestException('음성 길이를 확인할 수 없습니다.');
  }

  const seconds = Number(value);

  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new BadRequestException('유효하지 않은 음성 길이입니다.');
  }

  return seconds * 1000;
}

export function validatePostAudioMetadata(
  value: unknown,
): ValidatedPostAudioMetadata {
  // 1. JSON 기본 구조 확인
  if (
    !isRecord(value) ||
    !isRecord(value.format) ||
    !Array.isArray(value.streams)
  ) {
    throw new BadRequestException('음성 검사 결과가 올바르지 않습니다.');
  }

  const format = value.format;

  // 2. m4a를 포함하는 MOV/MP4 계열인지 확인
  if (
    typeof format.format_name !== 'string' ||
    !format.format_name.split(',').includes('mp4')
  ) {
    throw new BadRequestException('지원하지 않는 음성 파일 형식입니다.');
  }

  // 3. 영상·추가 트랙 없이 트랙 하나만 허용
  if (value.streams.length !== 1) {
    throw new BadRequestException('음성 트랙 하나만 포함해야 합니다.');
  }

  const stream: unknown = value.streams[0];

  // 4. 앱에서 녹음하는 AAC-LC 오디오인지 확인
  if (
    !isRecord(stream) ||
    stream.codec_type !== 'audio' ||
    stream.codec_name !== 'aac' ||
    stream.profile !== 'LC'
  ) {
    throw new BadRequestException('AAC-LC 음성만 업로드할 수 있습니다.');
  }

  // 5. 파일과 트랙 길이 중 더 긴 값을 기준으로 제한 검사
  const durationMs = Math.max(
    readDurationMs(format.duration),
    readDurationMs(stream.duration),
  );

  if (durationMs > POST_AUDIO_LIMITS.maxDurationMs) {
    throw new BadRequestException('음성은 최대 60초까지 업로드할 수 있습니다.');
  }

  // DB에는 정수 밀리초로 저장한다.
  return {
    durationMs: Math.ceil(durationMs),
  };
}
