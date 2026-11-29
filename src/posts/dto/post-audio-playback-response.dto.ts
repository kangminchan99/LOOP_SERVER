import { ApiProperty } from '@nestjs/swagger';

export class PostAudioPlaybackResponseDto {
  @ApiProperty({
    type: String,
    format: 'uri',
    description: '음성 재생용 임시 서명 URL',
  })
  url!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-11-29T03:01:00.000Z',
    description: '재생 URL의 예정 만료 시각. UTC ISO 8601',
  })
  expiresAt!: string;
}
