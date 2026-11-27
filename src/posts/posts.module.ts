import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationQueueModule } from '../queues/notification-queue/notification-queue.module';
import { PostsController } from './controllers/posts/posts.controller';
import { Post } from './entities/post.entity';
import { PostsService } from './services/posts/posts.service';
import { UploadModule } from '../upload/upload.module';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([Post]),
    NotificationQueueModule,
    AiModule,
    UploadModule,
  ],
  providers: [PostsService],
  controllers: [PostsController],
})
export class PostsModule {}
