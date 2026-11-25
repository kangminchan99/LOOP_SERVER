import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Post } from '../../posts/entities/post.entity';
import { User } from '../../users/entities/user.entity';
import { PostAudioAttachmentStatus } from '../types/post-audio-attachment-status';

@Entity('post_audio_attachments')
// 만료된 미연결 파일을 상태·만료 시각으로 조회한다.
@Index('IDX_post_audio_status_expires', ['status', 'expiresAt'])
// 값이 저장됐다면 최대 60초·2MiB 제한을 DB에서도 보장한다.
@Check('CHK_post_audio_duration', '"durationMs" > 0 AND "durationMs" <= 60000')
@Check('CHK_post_audio_size', '"sizeBytes" > 0 AND "sizeBytes" <= 2097152')
@Check(
  'CHK_post_audio_status',
  `"status" IN ('UPLOADING', 'READY', 'ATTACHED', 'DELETING')`,
)
@Check('CHK_post_audio_cleanup_attempts', '"cleanupAttempts" >= 0')
export class PostAudioAttachment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // 업로드한 사용자. 탈퇴하면 NULL로 바꾸되 파일 정리 정보는 남긴다.
  @Index('IDX_post_audio_owner')
  @Column({ type: 'integer', nullable: true })
  ownerId!: number | null;

  @ManyToOne(() => User, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'ownerId' })
  owner!: User | null;

  // URL이 아니라 서버가 생성한 S3 객체 키를 저장한다.
  @Column({ type: 'varchar', length: 512, unique: true })
  objectKey!: string;

  // 업로드 시작 시에는 아직 검사 전이므로 NULL을 허용한다.
  @Column({ type: 'integer', nullable: true })
  durationMs!: number | null;

  @Column({ type: 'integer', nullable: true })
  sizeBytes!: number | null;

  @Column({
    type: 'varchar',
    length: 16,
    default: PostAudioAttachmentStatus.UPLOADING,
  })
  status!: PostAudioAttachmentStatus;

  // 게시글을 등록하기 전에는 연결된 게시글이 없다.
  @Column({ type: 'integer', nullable: true })
  postId!: number | null;

  // 게시글 하나에 음성 하나만 연결하도록 UNIQUE 제약도 생성한다.
  @OneToOne(() => Post, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'postId' })
  post!: Post | null;

  // 미연결 업로드를 언제까지 사용할 수 있는지 서버가 지정한다.
  @Column({ type: 'timestamptz', precision: 3 })
  expiresAt!: Date;

  // 정리 시도 횟수. 재시도 간격 계산에 사용한다.
  @Column({ type: 'integer', default: 0 })
  cleanupAttempts!: number;

  // 다음 정리 시도가 가능한 시각. NULL이면 별도 대기 제한이 없다.
  @Column({
    type: 'timestamptz',
    precision: 3,
    nullable: true,
  })
  cleanupNextAttemptAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz', precision: 3 })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', precision: 3 })
  updatedAt!: Date;
}
