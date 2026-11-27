import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class CreatePostDto {
  @ApiProperty({
    example: '첫 게시글 제목',
    description: '게시글 제목',
    maxLength: 100,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @ApiProperty({
    example: '게시글 본문입니다.',
    description: '게시글 내용',
    maxLength: 5000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  content!: string;

  @ApiPropertyOptional({
    description: '음성 업로드 API에서 반환받은 첨부 ID',
    format: 'uuid',
    example: '00000000-0000-4000-8000-000000000001',
  })
  // 생략은 허용하지만, 값을 보냈다면 형식을 검사한다.
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsUUID('4')
  audioAttachmentId?: string;
}
