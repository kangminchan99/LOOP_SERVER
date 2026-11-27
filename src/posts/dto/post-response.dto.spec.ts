import { Post } from '../entities/post.entity';
import { PostResponseDto } from './post-response.dto';

describe('게시글 응답의 음성 메타데이터', () => {
  const post = Object.assign(new Post(), {
    id: 10,
    title: '제목',
    content: '본문',
  });

  it('음성을 조회하지 않은 기존 작성·수정 응답에는 audio를 추가하지 않는다', () => {
    expect(PostResponseDto.fromEntity(post)).not.toHaveProperty('audio');
  });

  it('조회했지만 음성이 없으면 명시적인 null을 반환한다', () => {
    expect(PostResponseDto.fromEntity(post, null)).toHaveProperty(
      'audio',
      null,
    );
  });

  it('입력 객체에 내부 경로·URL이 섞여도 길이만 복사한다', () => {
    const audio = {
      durationMs: 5000,
      objectKey: 'post-audio/private.m4a',
      url: 'https://example.invalid/signed-secret',
      ownerId: 1,
    };
    const result = PostResponseDto.fromEntity(post, audio);
    expect(result.audio).toEqual({ durationMs: 5000 });
    expect(JSON.stringify(result)).not.toContain('private.m4a');
    expect(JSON.stringify(result)).not.toContain('signed-secret');
    expect(result.audio).not.toBe(audio);
  });
});
