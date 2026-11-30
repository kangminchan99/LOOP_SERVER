import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { OpenAiService } from '../../../ai/services/open-ai/open-ai.service';
import { CacheService } from '../../../cache/cache.service';
import { getExternalEffectsEnabled } from '../../../config/external-effects.config';
import { NotificationQueueService } from '../../../queues/notification-queue/services/notification-queue/notification-queue.service';
import { PostAudioAttachmentsRepository } from '../../../upload/repositories/post-audio-attachments.repository';
import { UploadService } from '../../../upload/services/upload/upload.service';
import { PostAudioAttachmentStatus } from '../../../upload/types/post-audio-attachment-status';
import { UserBlock } from '../../../user-blocks/entities/user-block.entity';
import { User } from '../../../users/entities/user.entity';
import { CreatePostDto } from '../../dto/create-dto';
import { GetPostsQueryDto } from '../../dto/get-posts-query.dto';
import { GetPostsSearchQueryDto } from '../../dto/get-posts-search-query.dto';
import type { PostAudioResponseDto } from '../../dto/post-audio-response.dto';
import { PostListItemDto } from '../../dto/post-list-item-dto';
import { PostListPageDto } from '../../dto/post-list-page.dto';
import { Post } from '../../entities/post.entity';
import { PostAudioPlaybackResponseDto } from '../../dto/post-audio-playback-response.dto';

@Injectable()
export class PostsService {
  constructor(
    @InjectRepository(Post)
    private readonly postsRepository: Repository<Post>,
    private readonly notificationQueueService: NotificationQueueService,
    private readonly cacheService: CacheService,
    private readonly openAiService: OpenAiService,
    private readonly configService: ConfigService,

    // 게시글 저장과 첨부 연결을 하나의 트랜잭션으로 묶는다.
    private readonly dataSource: DataSource,

    // 첨부 소유권 조회·잠금과 연결 상태 변경에 사용한다.
    private readonly audioAttachmentsRepository: PostAudioAttachmentsRepository,

    private readonly uploadService: UploadService,
  ) {}

  private async invalidatePostListCache(): Promise<void> {
    await this.cacheService.deleteByPattern('posts:list:*');
  }

  async create(authorId: number, dto: CreatePostDto): Promise<Post> {
    // AI 차단으로 일부 게시글만 저장되지 않도록 쓰기 전에 확인한다.
    if (!getExternalEffectsEnabled(this.configService)) {
      throw new ServiceUnavailableException(
        '외부 작업이 비활성화되어 게시글 작성을 처리할 수 없습니다.',
      );
    }

    // 게시글 저장과 음성 첨부 연결을 함께 처리한다.
    const { post: savedPost, created } = await this.savePostWithAttachment(
      authorId,
      dto,
    );

    // 같은 첨부·내용의 재요청이면 AI·알림을 반복하지 않는다.
    if (!created) {
      return savedPost;
    }

    const summary = await this.openAiService.summarizePost({
      title: savedPost.title,
      content: savedPost.content,
    });

    if (summary) {
      savedPost.summary = summary;
      savedPost.summaryStatus = 'COMPLETED';
      savedPost.summaryError = null;
      savedPost.summaryGeneratedAt = new Date();
    } else {
      savedPost.summary = null;
      savedPost.summaryStatus =
        savedPost.content.length < 100 ? 'SKIPPED' : 'FAILED';
      savedPost.summaryError =
        savedPost.content.length < 100 ? null : 'AI_SUMMARY_FAILED';
      savedPost.summaryGeneratedAt = null;
    }

    const postWithSummary = await this.postsRepository.save(savedPost);

    await this.invalidatePostListCache();

    void this.notificationQueueService
      .addNewPostNotificationJob({
        postId: postWithSummary.id,
        title: postWithSummary.title,
        authorId,
      })
      .catch(() => undefined);

    return postWithSummary;
  }

  async findOne(id: number, viewerId?: number): Promise<Post> {
    const qb = this.postsRepository
      .createQueryBuilder('post')
      .where('post.id = :postId', { postId: id });

    // 로그인한 사용자가 차단한 작성자의 글은 조회에서 제외한다.
    if (viewerId !== undefined) {
      qb.andWhere(
        (queryBuilder) => {
          const blockedAuthor = queryBuilder
            .subQuery()
            .select('1')
            .from(UserBlock, 'userBlock')
            .where('userBlock.blockerId = :viewerId')
            .andWhere('userBlock.blockedUserId = post.authorId')
            .getQuery();

          return `NOT EXISTS ${blockedAuthor}`;
        },
        { viewerId },
      );
    }

    const post = await qb.getOne();

    // 없는 글과 차단으로 숨겨진 글에 같은 응답을 사용한다.
    if (!post) {
      throw new NotFoundException('게시글을 찾을 수 없습니다.');
    }

    return post;
  }

  async findDetail(
    id: number,
    viewerId?: number,
  ): Promise<{ post: Post; audio: PostAudioResponseDto | null }> {
    // 1. 게시글 존재 여부와 차단 관계를 먼저 확인한다.
    const post = await this.findOne(id, viewerId);

    // 2. 조회 가능한 게시글의 연결된 음성을 가져온다.
    const attachment =
      await this.audioAttachmentsRepository.findAttachedByPostId(
        this.dataSource.manager,
        post.id,
      );

    if (!attachment) {
      return { post, audio: null };
    }

    // 연결된 첨부에 검증 정보가 없다면 데이터 이상이다.
    if (attachment.durationMs === null) {
      throw new InternalServerErrorException(
        '음성 첨부 정보를 확인할 수 없습니다.',
      );
    }

    // 3. 내부 저장 경로는 제외하고 길이만 반환한다.
    return {
      post,
      audio: {
        durationMs: attachment.durationMs,
      },
    };
  }

  async findAudioPlayback(
    id: number,
    viewerId?: number,
  ): Promise<PostAudioPlaybackResponseDto> {
    // 1. 게시글 존재 여부와 차단 관계를 먼저 확인한다.
    const post = await this.findOne(id, viewerId);

    // 2. 해당 게시글에 연결된 음성만 조회한다.
    const attachment =
      await this.audioAttachmentsRepository.findAttachedByPostId(
        this.dataSource.manager,
        post.id,
      );

    if (!attachment) {
      throw new NotFoundException('재생할 음성을 찾을 수 없습니다.');
    }

    if (attachment.durationMs === null) {
      throw new InternalServerErrorException(
        '음성 첨부 정보를 확인할 수 없습니다.',
      );
    }

    // 3. 앱이 보낸 경로가 아니라 DB에 저장된 경로로 서명한다.
    return this.uploadService.createPostAudioPlaybackUrl(attachment.objectKey);
  }

  // 커서 기반 게시글 목록 조회 (최신순)
  async findListItems(
    query: GetPostsQueryDto,
    viewerId?: number,
  ): Promise<PostListPageDto> {
    const { cursor, limit = 20 } = query;

    const cacheCursor = cursor ?? 'first';
    const cacheKey = `posts:list:limit:${limit}:cursor:${cacheCursor}`;

    // 비로그인 조회만 공용 캐시를 사용한다.
    if (viewerId === undefined) {
      const cachedPage =
        await this.cacheService.getJson<PostListPageDto>(cacheKey);

      if (cachedPage) {
        return cachedPage;
      }
    }

    // 사용자 1명과의 JOIN은 행을 늘리지 않는다. raw 조회에는 take 대신 SQL LIMIT 사용.
    const qb = this.postsRepository
      .createQueryBuilder('post')
      .innerJoin(User, 'user', 'user.id = post.authorId')
      .select('post.id', 'postId')
      .addSelect('post.title', 'title')
      .addSelect('user.nickname', 'authorNickname')
      .addSelect('post.createdAt', 'createdAt')
      .orderBy('post.createdAt', 'DESC')
      .addOrderBy('post.id', 'DESC')
      .limit(limit + 1);

    // 로그인한 경우 본인이 차단한 작성자의 글을 제외한다.
    if (viewerId !== undefined) {
      qb.andWhere(
        (queryBuilder) => {
          const blockedAuthor = queryBuilder
            .subQuery()
            .select('1')
            .from(UserBlock, 'userBlock')
            .where('userBlock.blockerId = :viewerId')
            .andWhere('userBlock.blockedUserId = post.authorId')
            .getQuery();

          return `NOT EXISTS ${blockedAuthor}`;
        },
        { viewerId },
      );
    }

    if (cursor) {
      const [cursorCreatedAt, cursorPostId] = cursor.split('_');

      qb.andWhere(
        '(post.createdAt < :cursorCreatedAt OR (post.createdAt = :cursorCreatedAt AND post.id < :cursorPostId))',
        {
          cursorCreatedAt: new Date(cursorCreatedAt),
          cursorPostId: Number(cursorPostId),
        },
      );
    }

    const rows = await qb.getRawMany<{
      postId: number | string;
      title: string;
      authorNickname: string;
      createdAt: Date;
    }>();

    const hasNext = rows.length > limit;
    const pageRows = hasNext ? rows.slice(0, limit) : rows;

    const items: PostListItemDto[] = pageRows.map((row) => ({
      postId: Number(row.postId),
      title: row.title,
      authorNickname: row.authorNickname,
      createdAt: row.createdAt,
    }));

    const lastItem = items[items.length - 1];

    const nextCursor =
      hasNext && lastItem
        ? `${lastItem.createdAt.toISOString()}_${lastItem.postId}`
        : null;

    const result = {
      items,
      nextCursor,
      hasNext,
    };

    // 개인별 조회 결과가 공용 캐시에 섞이지 않도록 한다.
    if (viewerId === undefined) {
      await this.cacheService.setJson(cacheKey, result, 10);
    }

    return result;
  }

  // 게시글 검색 목록 조회 (제목/본문 기준)
  async searchListItems(
    query: GetPostsSearchQueryDto,
    viewerId?: number,
  ): Promise<PostListPageDto> {
    const { keyword, cursor, limit = 20 } = query;

    const qb = this.postsRepository
      .createQueryBuilder('post')
      .innerJoin(User, 'user', 'user.id = post.authorId')
      .select('post.id', 'postId')
      .addSelect('post.title', 'title')
      .addSelect('user.nickname', 'authorNickname')
      .addSelect('post.createdAt', 'createdAt')
      .where('(post.title ILIKE :keyword OR post.content ILIKE :keyword)', {
        keyword: `%${keyword}%`,
      })
      .orderBy('post.createdAt', 'DESC')
      .addOrderBy('post.id', 'DESC')
      .limit(limit + 1);

    if (viewerId !== undefined) {
      qb.andWhere(
        (queryBuilder) => {
          const blockedAuthor = queryBuilder
            .subQuery()
            .select('1')
            .from(UserBlock, 'userBlock')
            .where('userBlock.blockerId = :viewerId')
            .andWhere('userBlock.blockedUserId = post.authorId')
            .getQuery();

          return `NOT EXISTS ${blockedAuthor}`;
        },
        { viewerId },
      );
    }

    if (cursor) {
      const [cursorCreatedAt, cursorPostId] = cursor.split('_');

      qb.andWhere(
        '(post.createdAt < :cursorCreatedAt OR (post.createdAt = :cursorCreatedAt AND post.id < :cursorPostId))',
        {
          cursorCreatedAt: new Date(cursorCreatedAt),
          cursorPostId: Number(cursorPostId),
        },
      );
    }

    const rows = await qb.getRawMany<{
      postId: number | string;
      title: string;
      authorNickname: string;
      createdAt: Date;
    }>();

    const hasNext = rows.length > limit;
    const pageRows = hasNext ? rows.slice(0, limit) : rows;

    const items: PostListItemDto[] = pageRows.map((row) => ({
      postId: Number(row.postId),
      title: row.title,
      authorNickname: row.authorNickname,
      createdAt: row.createdAt,
    }));

    const lastItem = items[items.length - 1];

    const nextCursor =
      hasNext && lastItem
        ? `${lastItem.createdAt.toISOString()}_${lastItem.postId}`
        : null;

    return {
      items,
      nextCursor,
      hasNext,
    };
  }

  async remove(userId: number, postId: number): Promise<Post> {
    const deletedPost = await this.dataSource.transaction(async (manager) => {
      const posts = manager.getRepository(Post);

      // 1. 게시글을 조회하고 삭제가 끝날 때까지 잠근다.
      const post = await posts.findOne({
        where: { id: postId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!post) {
        throw new NotFoundException('게시글을 찾을 수 없습니다.');
      }

      // 2. 작성자 본인인지 먼저 확인한다.
      if (post.authorId !== userId) {
        throw new ForbiddenException('본인의 게시글만 삭제할 수 있습니다.');
      }

      // 3. 같은 manager로 음성을 분리하고 정리 대상으로 전환한다.
      await this.audioAttachmentsRepository.detachForPostDeletion(
        manager,
        post.id,
      );

      // 4. 게시글도 같은 트랜잭션으로 삭제한다.
      const result = await posts.delete(post.id);

      if (result.affected !== 1) {
        throw new NotFoundException('게시글을 찾을 수 없습니다.');
      }

      return post;
    });

    // 5. DB 커밋이 완료된 뒤 목록 캐시를 비운다.
    await this.invalidatePostListCache();

    return deletedPost;
  }

  // 게시글 수정 (작성자만 가능)
  async update(
    userId: number,
    postId: number,
    dto: Partial<CreatePostDto>,
  ): Promise<Post> {
    const post = await this.postsRepository.findOneBy({ id: postId });
    if (!post) throw new NotFoundException('게시글을 찾을 수 없습니다.');
    if (post.authorId !== userId) {
      throw new ForbiddenException('본인의 게시글만 수정할 수 있습니다.');
    }
    if (dto.title !== undefined) {
      post.title = dto.title.trim();
    }
    if (dto.content !== undefined) {
      post.content = dto.content.trim();
    }

    const updatedPost = await this.postsRepository.save(post);

    await this.invalidatePostListCache();

    return updatedPost;
  }

  private async savePostWithAttachment(
    authorId: number,
    dto: CreatePostDto,
  ): Promise<{ post: Post; created: boolean }> {
    return this.dataSource.transaction(async (manager) => {
      const title = dto.title.trim();
      const content = dto.content.trim();
      const attachmentId = dto.audioAttachmentId;
      const posts = manager.getRepository(Post);

      // 1. 내 첨부를 조회하고 트랜잭션이 끝날 때까지 잠근다.
      if (attachmentId !== undefined) {
        const attachment =
          await this.audioAttachmentsRepository.findOwnedByIdForUpdate(
            manager,
            attachmentId,
            authorId,
          );

        if (!attachment) {
          throw new NotFoundException('음성 첨부를 찾을 수 없습니다.');
        }

        // 2. 같은 첨부로 동일한 글을 재요청하면 기존 글을 반환한다.
        if (
          attachment.status === PostAudioAttachmentStatus.ATTACHED &&
          attachment.postId !== null
        ) {
          const existing = await posts.findOneBy({
            id: attachment.postId,
            authorId,
          });

          if (
            existing &&
            existing.title === title &&
            existing.content === content
          ) {
            return { post: existing, created: false };
          }

          throw new ConflictException('이미 사용된 음성 첨부입니다.');
        }

        // 3. 업로드 완료·미연결 상태만 허용한다.
        if (
          attachment.status !== PostAudioAttachmentStatus.READY ||
          attachment.postId !== null
        ) {
          throw new ConflictException('연결할 수 없는 음성 첨부입니다.');
        }
      }

      // 4. 같은 트랜잭션의 Repository로 게시글을 저장한다.
      const post = await posts.save(
        posts.create({
          title,
          content,
          authorId,
          summaryStatus: 'PENDING',
        }),
      );

      // 5. DB 현재 시각의 만료 조건까지 재확인하며 연결한다.
      if (attachmentId !== undefined) {
        const attached = await this.audioAttachmentsRepository.markAttached(
          manager,
          attachmentId,
          authorId,
          post.id,
        );

        if (!attached) {
          throw new ConflictException(
            '음성 첨부가 만료되었거나 연결할 수 없습니다.',
          );
        }
      }

      return { post, created: true };
    });
  }
}
