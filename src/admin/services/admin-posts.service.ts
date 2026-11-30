import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import { CacheService } from '../../cache/cache.service';
import { Post } from '../../posts/entities/post.entity';
import { PostAudioAttachmentsRepository } from '../../upload/repositories/post-audio-attachments.repository';
import { User } from '../../users/entities/user.entity';
import { AdminPostListItemDto } from '../dto/admin-post-list-item.dto';
import { GetAdminPostsQueryDto } from '../dto/get-admin-posts-query.dto';

@Injectable()
export class AdminPostsService {
  constructor(
    @InjectRepository(Post)
    private readonly postsRepository: Repository<Post>,

    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,

    private readonly cacheService: CacheService,

    private readonly dataSource: DataSource,

    private readonly audioAttachmentsRepository: PostAudioAttachmentsRepository,
  ) {}

  async findList(query: GetAdminPostsQueryDto): Promise<{
    items: AdminPostListItemDto[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const queryBuilder = this.postsRepository
      .createQueryBuilder('post')
      .orderBy('post.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (search) {
      queryBuilder.andWhere(
        new Brackets((qb) => {
          qb.where('post.title ILIKE :search', {
            search: `%${search}%`,
          }).orWhere('post.content ILIKE :search', {
            search: `%${search}%`,
          });
        }),
      );
    }

    const [posts, total] = await queryBuilder.getManyAndCount();

    const authorIds = [...new Set(posts.map((post) => post.authorId))];

    const authors = authorIds.length
      ? await this.usersRepository.findByIds(authorIds)
      : [];

    const authorMap = new Map(
      authors.map((author) => [author.id, author.nickname]),
    );

    return {
      items: posts.map((post) => ({
        id: post.id,
        title: post.title,
        contentPreview:
          post.content.length > 80
            ? `${post.content.slice(0, 80)}...`
            : post.content,
        authorId: post.authorId,
        authorNickname: authorMap.get(post.authorId) ?? null,
        summaryStatus: post.summaryStatus,
        createdAt: post.createdAt,
        updatedAt: post.updatedAt,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async remove(postId: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const posts = manager.getRepository(Post);

      // 1. 삭제할 게시글을 조회하고 잠근다.
      const post = await posts.findOne({
        where: { id: postId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!post) {
        throw new NotFoundException('게시글을 찾을 수 없습니다.');
      }

      // 2. 같은 트랜잭션에서 음성을 정리 대상으로 전환한다.
      await this.audioAttachmentsRepository.detachForPostDeletion(
        manager,
        post.id,
      );

      // 3. 게시글을 삭제한다.
      const result = await posts.delete(post.id);

      if (result.affected !== 1) {
        throw new NotFoundException('게시글을 찾을 수 없습니다.');
      }
    });

    // 4. 커밋이 완료된 뒤 목록 캐시를 비운다.
    await this.cacheService.deleteByPattern('posts:list:*');
  }
}
