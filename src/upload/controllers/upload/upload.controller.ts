import {
  BadRequestException,
  Controller,
  Post,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { POST_AUDIO_LIMITS } from '../../constants/post-audio.constants';
import { PostAudioUploadResponseDto } from '../../dto/post-audio-upload-response.dto';
import { PostAudioUploadService } from '../../services/post-audio-upload.service';
import { UploadService } from '../../services/upload/upload.service';

@ApiTags('Upload')
@Controller('upload')
export class UploadController {
  constructor(
    private readonly uploadService: UploadService,
    private readonly postAudioUploadService: PostAudioUploadService,
  ) {}

  @ApiOperation({ summary: '프로필 이미지 업로드' })
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: {
        image: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('image', {
      limits: {
        // 메모리 기반 업로드에서 과도한 메모리 점유를 막기 위한 1차 제한
        fileSize: 2 * 1024 * 1024, // 2MB
      },
      fileFilter: (req, file, cb) => {
        // 확장자가 아니라 MIME 타입 기준으로 허용 대상을 제한
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(file.mimetype)) {
          return cb(
            new BadRequestException(
              '지원하지 않는 이미지 형식입니다. (jpeg, png, webp만 허용)',
            ),
            false,
          );
        }
        return cb(null, true);
      },
    }),
  )
  @Throttle({ default: { ttl: 60_000, limit: 10 } }) // 60초에 10번 요청 제한
  @UseGuards(JwtAuthGuard)
  @Post('profile-image')
  async uploadProfileImage(
    @CurrentUser() userId: number,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<{ profileImageUrl: string }> {
    // Guard를 통과했더라도 user 객체가 비정상인 경우를 방어
    if (!userId) {
      throw new UnauthorizedException('유효한 사용자 정보가 없습니다.');
    }

    // 인터셉터를 통과했더라도 파일 누락 케이스를 최종 방어
    if (!file) {
      throw new BadRequestException('이미지 파일(image)은 필수입니다.');
    }

    const { signedUrl } = await this.uploadService.uploadProfileImage(
      userId,
      file,
    );
    // 응답에는 key가 아닌 Presigned URL을 내려 앱에서 바로 표시할 수 있게 한다.
    return { profileImageUrl: signedUrl };
  }

  @ApiOperation({ summary: '게시글 음성 첨부 업로드' })
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ type: PostAudioUploadResponseDto })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['audio'],
      properties: {
        audio: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @UseInterceptors(
    FileInterceptor('audio', {
      storage: memoryStorage(),
      limits: {
        fileSize: POST_AUDIO_LIMITS.maxSizeBytes + 1,
        files: 1,
        fields: 0,
      },
    }),
  )
  @Post('post-audio')
  uploadPostAudio(
    @CurrentUser() userId: number,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<PostAudioUploadResponseDto> {
    if (!file) {
      throw new BadRequestException('음성 파일(audio)은 필수입니다.');
    }

    return this.postAudioUploadService.upload(userId, file.buffer);
  }
}
