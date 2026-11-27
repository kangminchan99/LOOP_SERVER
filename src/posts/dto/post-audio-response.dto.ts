import { ApiProperty } from '@nestjs/swagger';

export class PostAudioResponseDto {
  @ApiProperty({
    type: Number,
    example: 5000,
    minimum: 1,
    maximum: 60000,
    description: '서버에서 검증한 음성 길이. 밀리초 단위',
  })
  durationMs!: number;
}
