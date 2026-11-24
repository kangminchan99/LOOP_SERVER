import { BadRequestException } from '@nestjs/common';
import { validatePostAudioMetadata } from './post-audio-metadata.validator';

// 테스트마다 새 객체를 만들어 다른 테스트에 영향을 주지 않는다.
function createMetadata() {
  return {
    format: {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      duration: '5.000',
    },
    streams: [
      {
        codec_type: 'audio',
        codec_name: 'aac',
        profile: 'LC',
        duration: '5.000',
      },
    ],
  };
}

describe('validatePostAudioMetadata', () => {
  it('정상 AAC-LC 음성의 길이를 밀리초로 반환한다', () => {
    expect(validatePostAudioMetadata(createMetadata())).toEqual({
      durationMs: 5000,
    });
  });

  it('정확히 60초인 음성은 허용한다', () => {
    const metadata = createMetadata();
    metadata.format.duration = '60.000';
    metadata.streams[0].duration = '60.000';

    expect(validatePostAudioMetadata(metadata)).toEqual({
      durationMs: 60000,
    });
  });

  it('파일과 트랙 중 더 긴 길이를 사용하고 밀리초 단위로 올림한다', () => {
    const metadata = createMetadata();
    metadata.format.duration = '5.000';
    metadata.streams[0].duration = '5.1234';

    expect(validatePostAudioMetadata(metadata)).toEqual({
      durationMs: 5124,
    });
  });

  // 파일이나 트랙 중 하나만 제한을 넘어도 거절해야 한다.
  it.each([
    ['60.001', '5.000'],
    ['5.000', '60.001'],
  ])(
    '길이가 파일 %s초, 트랙 %s초이면 거절한다',
    (formatDuration, streamDuration) => {
      const metadata = createMetadata();
      metadata.format.duration = formatDuration;
      metadata.streams[0].duration = streamDuration;

      expect(() => validatePostAudioMetadata(metadata)).toThrow(
        BadRequestException,
      );
    },
  );

  it.each(['', ' ', 'N/A', 'NaN', 'Infinity', '0', '-1'])(
    '잘못된 길이 %j를 거절한다',
    (duration) => {
      const metadata = createMetadata();

      // 파일 길이 검증
      metadata.format.duration = duration;
      expect(() => validatePostAudioMetadata(metadata)).toThrow(
        BadRequestException,
      );

      // 트랙 길이 검증
      metadata.format.duration = '5.000';
      metadata.streams[0].duration = duration;
      expect(() => validatePostAudioMetadata(metadata)).toThrow(
        BadRequestException,
      );
    },
  );

  it('다른 컨테이너 형식을 거절한다', () => {
    const metadata = createMetadata();
    metadata.format.format_name = 'wav';

    expect(() => validatePostAudioMetadata(metadata)).toThrow(
      BadRequestException,
    );
  });

  it.each([0, 2])('트랙이 %i개이면 거절한다', (count) => {
    const metadata = createMetadata();
    metadata.streams = Array.from({ length: count }, () => ({
      ...metadata.streams[0],
    }));

    expect(() => validatePostAudioMetadata(metadata)).toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['video', 'aac', 'LC'],
    ['audio', 'mp3', 'LC'],
    ['audio', 'aac', 'HE-AAC'],
  ])(
    '허용하지 않는 트랙 설정 %s / %s / %s를 거절한다',
    (codecType, codecName, profile) => {
      const metadata = createMetadata();
      metadata.streams[0].codec_type = codecType;
      metadata.streams[0].codec_name = codecName;
      metadata.streams[0].profile = profile;

      expect(() => validatePostAudioMetadata(metadata)).toThrow(
        BadRequestException,
      );
    },
  );

  it.each([
    { value: null },
    { value: {} },
    { value: { format: null, streams: [] } },
  ])('잘못된 JSON 구조를 거절한다: %j', ({ value }) => {
    expect(() => validatePostAudioMetadata(value)).toThrow(BadRequestException);
  });
});
