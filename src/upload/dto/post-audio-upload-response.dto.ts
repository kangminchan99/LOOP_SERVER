import { ApiProperty } from '@nestjs/swagger';

export class PostAudioUploadResponseDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    description: '게시글 등록 시 전달할 음성 첨부 ID',
  })
  audioAttachmentId!: string;

  @ApiProperty({
    example: 5000,
    description: '서버에서 검사한 음성 길이. 밀리초 단위',
  })
  durationMs!: number;

  @ApiProperty({
    example: 80000,
    description: '업로드한 파일의 실제 크기. 바이트 단위',
  })
  sizeBytes!: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: '이 첨부를 게시글에 연결할 수 있는 만료 시각',
  })
  expiresAt!: string;
}
