import { BadRequestException } from '@nestjs/common';
import { createValidationPipe } from '../../common/pipes/create-validation-pipe';
import { CreatePostDto } from './create-dto';

describe('게시글 작성 음성 첨부 요청 검증', () => {
  const validId = '00000000-0000-4000-8000-000000000001';
  const pipe = createValidationPipe();
  const transform = (body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype: CreatePostDto });

  it('기존 제목·본문만 있는 요청을 유지한다', async () => {
    await expect(
      transform({ title: '제목', content: '본문' }),
    ).resolves.toEqual({ title: '제목', content: '본문' });
  });

  it('업로드 응답의 UUID v4 첨부 ID를 허용한다', async () => {
    await expect(
      transform({ title: '제목', content: '본문', audioAttachmentId: validId }),
    ).resolves.toMatchObject({ audioAttachmentId: validId });
  });

  it.each([
    null,
    '',
    'invalid',
    123,
    [],
    {},
    '00000000-0000-1000-8000-000000000001',
  ])('잘못된 첨부 값 %p를 거절한다', async (value) => {
    await expect(
      transform({ title: '제목', content: '본문', audioAttachmentId: value }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('클라이언트가 첨부 소유자·게시글 ID·상태를 지정할 수 없다', async () => {
    await expect(
      transform({
        title: '제목',
        content: '본문',
        audioAttachmentId: validId,
        ownerId: 1,
        postId: 1,
        status: 'ATTACHED',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
