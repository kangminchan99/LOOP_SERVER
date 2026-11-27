import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { UploadController } from './controllers/upload/upload.controller';
import { PostAudioAttachment } from './entities/post-audio-attachment.entity';
import { PostAudioAttachmentsRepository } from './repositories/post-audio-attachments.repository';
import { PostAudioCleanupService } from './services/post-audio-cleanup.service';
import { PostAudioProbeService } from './services/post-audio-probe.service';
import { PostAudioUploadService } from './services/post-audio-upload.service';
import { PostAudioValidationService } from './services/post-audio-validation.service';
import { UploadService } from './services/upload/upload.service';

@Module({
  // 기존 사용자 Repository를 유지하고 음성 첨부 Repository를 등록한다.
  imports: [TypeOrmModule.forFeature([User, PostAudioAttachment])],
  providers: [
    UploadService,
    PostAudioAttachmentsRepository,
    PostAudioProbeService,
    PostAudioValidationService,
    PostAudioUploadService,
    PostAudioCleanupService,
  ],
  controllers: [UploadController],
  // 다른 모듈에서도 기존 업로드 서비스와 정리 서비스를 사용한다.
  exports: [
    UploadService,
    PostAudioCleanupService,
    // 게시글 서비스에서도 첨부 조회·연결에 사용한다.
    PostAudioAttachmentsRepository,
  ],
})
export class UploadModule {}
