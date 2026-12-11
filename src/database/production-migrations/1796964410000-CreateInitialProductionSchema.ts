import type { MigrationInterface, QueryRunner } from 'typeorm';

export const PRODUCTION_MIGRATIONS_TABLE = 'loop_schema_migrations';

// 빈 PostgreSQL에서 검증한 운영 기준선. 개발·테스트 이력과 시드 데이터는 없다.
const INITIAL_SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

CREATE TYPE public.chat_messages_type_enum AS ENUM (
    'TEXT',
    'IMAGE',
    'SYSTEM'
);

CREATE TYPE public.chat_rooms_type_enum AS ENUM (
    'DIRECT',
    'GROUP'
);

CREATE TABLE public.attendances (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "checkedDate" date NOT NULL,
    "streakCount" integer DEFAULT 1 NOT NULL,
    "rewardPoint" integer DEFAULT 10 NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.attendances_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.attendances_id_seq OWNED BY public.attendances.id;

CREATE TABLE public.chat_messages (
    id integer NOT NULL,
    "roomId" integer NOT NULL,
    "senderId" integer,
    content text NOT NULL,
    type public.chat_messages_type_enum DEFAULT 'TEXT'::public.chat_messages_type_enum NOT NULL,
    "deletedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.chat_messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.chat_messages_id_seq OWNED BY public.chat_messages.id;

CREATE TABLE public.chat_room_participants (
    id integer NOT NULL,
    "roomId" integer NOT NULL,
    "userId" integer NOT NULL,
    "lastReadMessageId" integer,
    "notificationEnabled" boolean DEFAULT true NOT NULL,
    "joinedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "leftAt" timestamp(3) with time zone
);

CREATE SEQUENCE public.chat_room_participants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.chat_room_participants_id_seq OWNED BY public.chat_room_participants.id;

CREATE TABLE public.chat_rooms (
    id integer NOT NULL,
    type public.chat_rooms_type_enum DEFAULT 'DIRECT'::public.chat_rooms_type_enum NOT NULL,
    "directKey" character varying(100),
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.chat_rooms_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.chat_rooms_id_seq OWNED BY public.chat_rooms.id;

CREATE TABLE public.comments (
    id integer NOT NULL,
    "postId" integer NOT NULL,
    "authorId" integer NOT NULL,
    content character varying(500) NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.comments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.comments_id_seq OWNED BY public.comments.id;

CREATE TABLE public.coupon_events (
    id integer NOT NULL,
    title character varying(100) NOT NULL,
    "totalQuantity" integer NOT NULL,
    "issuedCount" integer DEFAULT 0 NOT NULL,
    "startsAt" timestamp(3) with time zone NOT NULL,
    "endsAt" timestamp(3) with time zone NOT NULL,
    "couponExpiresAt" timestamp(3) with time zone NOT NULL,
    "isActive" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_coupon_events_expiration" CHECK (("endsAt" < "couponExpiresAt")),
    CONSTRAINT "CHK_coupon_events_issued_nonnegative" CHECK (("issuedCount" >= 0)),
    CONSTRAINT "CHK_coupon_events_issued_within_total" CHECK (("issuedCount" <= "totalQuantity")),
    CONSTRAINT "CHK_coupon_events_period" CHECK (("startsAt" < "endsAt")),
    CONSTRAINT "CHK_coupon_events_total_positive" CHECK (("totalQuantity" > 0))
);

CREATE SEQUENCE public.coupon_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.coupon_events_id_seq OWNED BY public.coupon_events.id;

CREATE TABLE public.daily_service_stats (
    id integer NOT NULL,
    date date NOT NULL,
    "newUsers" integer DEFAULT 0 NOT NULL,
    "newPosts" integer DEFAULT 0 NOT NULL,
    "newComments" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.daily_service_stats_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.daily_service_stats_id_seq OWNED BY public.daily_service_stats.id;

CREATE TABLE public.fcm_tokens (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    token character varying(512) NOT NULL,
    platform character varying(20) NOT NULL,
    "lastUsedAt" timestamp without time zone,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.fcm_tokens_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.fcm_tokens_id_seq OWNED BY public.fcm_tokens.id;

CREATE TABLE public.notifications (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    type character varying(50) NOT NULL,
    title character varying(100) NOT NULL,
    body character varying(500) NOT NULL,
    data jsonb,
    "readAt" timestamp without time zone,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.notifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.notifications_id_seq OWNED BY public.notifications.id;

CREATE TABLE public.post_audio_attachments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "ownerId" integer,
    "objectKey" character varying(512) NOT NULL,
    "durationMs" integer,
    "sizeBytes" integer,
    status character varying(16) DEFAULT 'UPLOADING'::character varying NOT NULL,
    "postId" integer,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "cleanupAttempts" integer DEFAULT 0 NOT NULL,
    "cleanupNextAttemptAt" timestamp(3) with time zone,
    CONSTRAINT "CHK_post_audio_cleanup_attempts" CHECK (("cleanupAttempts" >= 0)),
    CONSTRAINT "CHK_post_audio_duration" CHECK ((("durationMs" > 0) AND ("durationMs" <= 60000))),
    CONSTRAINT "CHK_post_audio_size" CHECK ((("sizeBytes" > 0) AND ("sizeBytes" <= 2097152))),
    CONSTRAINT "CHK_post_audio_status" CHECK (((status)::text = ANY ((ARRAY['UPLOADING'::character varying, 'READY'::character varying, 'ATTACHED'::character varying, 'DELETING'::character varying])::text[])))
);

CREATE TABLE public.posts (
    id integer NOT NULL,
    title character varying(100) NOT NULL,
    content text NOT NULL,
    "authorId" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT now() NOT NULL,
    summary text,
    "summaryStatus" character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "summaryError" character varying(100),
    "summaryGeneratedAt" timestamp with time zone
);

CREATE SEQUENCE public.posts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.posts_id_seq OWNED BY public.posts.id;

CREATE TABLE public.social_accounts (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    provider character varying(20) NOT NULL,
    "providerUserId" character varying(100) NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.social_accounts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.social_accounts_id_seq OWNED BY public.social_accounts.id;

CREATE TABLE public.user_blocks (
    id integer NOT NULL,
    "blockerId" integer NOT NULL,
    "blockedUserId" integer NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "CHK_user_blocks_not_self" CHECK (("blockerId" <> "blockedUserId"))
);

CREATE SEQUENCE public.user_blocks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.user_blocks_id_seq OWNED BY public.user_blocks.id;

CREATE TABLE public.user_coupons (
    id integer NOT NULL,
    "eventId" integer NOT NULL,
    "userId" integer,
    "issuedAt" timestamp(3) with time zone NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT "CHK_user_coupons_expiration" CHECK (("expiresAt" > "issuedAt"))
);

CREATE SEQUENCE public.user_coupons_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.user_coupons_id_seq OWNED BY public.user_coupons.id;

CREATE TABLE public.users (
    id integer NOT NULL,
    email character varying,
    password character varying,
    nickname character varying,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    "profileImageUrl" character varying,
    point integer DEFAULT 0 NOT NULL,
    role character varying(20) DEFAULT 'USER'::character varying NOT NULL
);

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

ALTER TABLE ONLY public.attendances ALTER COLUMN id SET DEFAULT nextval('public.attendances_id_seq'::regclass);

ALTER TABLE ONLY public.chat_messages ALTER COLUMN id SET DEFAULT nextval('public.chat_messages_id_seq'::regclass);

ALTER TABLE ONLY public.chat_room_participants ALTER COLUMN id SET DEFAULT nextval('public.chat_room_participants_id_seq'::regclass);

ALTER TABLE ONLY public.chat_rooms ALTER COLUMN id SET DEFAULT nextval('public.chat_rooms_id_seq'::regclass);

ALTER TABLE ONLY public.comments ALTER COLUMN id SET DEFAULT nextval('public.comments_id_seq'::regclass);

ALTER TABLE ONLY public.coupon_events ALTER COLUMN id SET DEFAULT nextval('public.coupon_events_id_seq'::regclass);

ALTER TABLE ONLY public.daily_service_stats ALTER COLUMN id SET DEFAULT nextval('public.daily_service_stats_id_seq'::regclass);

ALTER TABLE ONLY public.fcm_tokens ALTER COLUMN id SET DEFAULT nextval('public.fcm_tokens_id_seq'::regclass);

ALTER TABLE ONLY public.notifications ALTER COLUMN id SET DEFAULT nextval('public.notifications_id_seq'::regclass);

ALTER TABLE ONLY public.posts ALTER COLUMN id SET DEFAULT nextval('public.posts_id_seq'::regclass);

ALTER TABLE ONLY public.social_accounts ALTER COLUMN id SET DEFAULT nextval('public.social_accounts_id_seq'::regclass);

ALTER TABLE ONLY public.user_blocks ALTER COLUMN id SET DEFAULT nextval('public.user_blocks_id_seq'::regclass);

ALTER TABLE ONLY public.user_coupons ALTER COLUMN id SET DEFAULT nextval('public.user_coupons_id_seq'::regclass);

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

ALTER TABLE ONLY public.fcm_tokens
    ADD CONSTRAINT "PK_0802a779d616597e9330bb9a7cc" PRIMARY KEY (id);

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT "PK_0bae5f5cab7574a84889462187c" PRIMARY KEY (id);

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT "PK_2829ac61eff60fcec60d7274b9e" PRIMARY KEY (id);

ALTER TABLE ONLY public.chat_room_participants
    ADD CONSTRAINT "PK_2fb4058c329ab4f75ba14443764" PRIMARY KEY (id);

ALTER TABLE ONLY public.coupon_events
    ADD CONSTRAINT "PK_3599632fdf6abf81d9a3d7345b4" PRIMARY KEY (id);

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT "PK_40c55ee0e571e268b0d3cd37d10" PRIMARY KEY (id);

ALTER TABLE ONLY public.attendances
    ADD CONSTRAINT "PK_483ed97cd4cd43ab4a117516b69" PRIMARY KEY (id);

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY (id);

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "PK_8bf68bc960f2b69e818bdb90dcb" PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY (id);

ALTER TABLE ONLY public.user_coupons
    ADD CONSTRAINT "PK_b9e7272f1f73463f57827b601ca" PRIMARY KEY (id);

ALTER TABLE ONLY public.post_audio_attachments
    ADD CONSTRAINT "PK_be39988277d1b56cd2860f6fb5e" PRIMARY KEY (id);

ALTER TABLE ONLY public.chat_rooms
    ADD CONSTRAINT "PK_c69082bd83bffeb71b0f455bd59" PRIMARY KEY (id);

ALTER TABLE ONLY public.daily_service_stats
    ADD CONSTRAINT "PK_e84f1f218f9de79618d633c0f82" PRIMARY KEY (id);

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT "PK_e9e58d2d8e9fafa20af914d9750" PRIMARY KEY (id);

ALTER TABLE ONLY public.post_audio_attachments
    ADD CONSTRAINT "REL_9d410fa772a93c0772ff7de9eb" UNIQUE ("postId");

ALTER TABLE ONLY public.fcm_tokens
    ADD CONSTRAINT "UQ_639c0f1d38d97d778122d4f2998" UNIQUE (token);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE (email);

ALTER TABLE ONLY public.daily_service_stats
    ADD CONSTRAINT "UQ_a4d4b0d0e910106a8ff2bb34e72" UNIQUE (date);

ALTER TABLE ONLY public.attendances
    ADD CONSTRAINT "UQ_ce72d4d0c7291fc785ae4913599" UNIQUE ("userId", "checkedDate");

ALTER TABLE ONLY public.post_audio_attachments
    ADD CONSTRAINT "UQ_d2d8475090b73521362d09ef3cb" UNIQUE ("objectKey");

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT "UQ_e2851f6842b0fa1d9e030cb8355" UNIQUE (provider, "providerUserId");

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT "UQ_user_blocks_blocker_target" UNIQUE ("blockerId", "blockedUserId");

ALTER TABLE ONLY public.user_coupons
    ADD CONSTRAINT "UQ_user_coupons_event_user" UNIQUE ("eventId", "userId");

CREATE INDEX "IDX_21e65af2f4f242d4c85a92aff4" ON public.notifications USING btree ("userId", "createdAt");

CREATE UNIQUE INDEX "IDX_4accb4b7faba39f257b96e3ba7" ON public.chat_room_participants USING btree ("roomId", "userId");

CREATE INDEX "IDX_5e20bdbc6b72f0da23eb2ff1b6" ON public.attendances USING btree ("userId");

CREATE INDEX "IDX_642d4f7ba5c6e019c2d8f5332a" ON public.fcm_tokens USING btree ("userId");

CREATE UNIQUE INDEX "IDX_6f2ac9e63ea1db5c75212c2cd7" ON public.chat_rooms USING btree ("directKey");

CREATE UNIQUE INDEX "IDX_773a2369c26dbb843502079c6a" ON public.social_accounts USING btree ("userId", provider);

CREATE INDEX "IDX_a2da493d073ed8ae390b2c4e43" ON public.comments USING btree ("postId", "createdAt", id);

CREATE INDEX "IDX_c5a322ad12a7bf95460c958e80" ON public.posts USING btree ("authorId");

CREATE INDEX "IDX_coupon_events_created_at_id" ON public.coupon_events USING btree ("createdAt", id);

CREATE INDEX "IDX_f3605e28c2044dc4812410576b" ON public.chat_messages USING btree ("roomId", "createdAt", id);

CREATE INDEX "IDX_fccf8ad12448a532feb8127280" ON public.posts USING btree ("createdAt", id);

CREATE INDEX "IDX_post_audio_owner" ON public.post_audio_attachments USING btree ("ownerId");

CREATE INDEX "IDX_post_audio_status_expires" ON public.post_audio_attachments USING btree (status, "expiresAt");

CREATE INDEX "IDX_user_blocks_blocker_created_id" ON public.user_blocks USING btree ("blockerId", "createdAt", id);

CREATE INDEX "IDX_user_coupons_user_issued_id" ON public.user_coupons USING btree ("userId", "issuedAt", id);

ALTER TABLE ONLY public.chat_room_participants
    ADD CONSTRAINT "FK_2b9c65aa497b5b69da6ad4dfc91" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.chat_room_participants
    ADD CONSTRAINT "FK_4205ba9071811d6b780863f997a" FOREIGN KEY ("lastReadMessageId") REFERENCES public.chat_messages(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.user_coupons
    ADD CONSTRAINT "FK_421950d669cbfe30e6d9ae06a51" FOREIGN KEY ("eventId") REFERENCES public.coupon_events(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_4548cc4a409b8651ec75f70e280" FOREIGN KEY ("authorId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.fcm_tokens
    ADD CONSTRAINT "FK_642d4f7ba5c6e019c2d8f5332a5" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT "FK_692a909ee0fa9383e7859f9b406" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT "FK_7de933c3670ec71c68aca0afd56" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_coupons
    ADD CONSTRAINT "FK_8c358ab3b82c503b6c1c30350bf" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT "FK_91f00e71d2c6caa9e15bca2b1fe" FOREIGN KEY ("blockedUserId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_audio_attachments
    ADD CONSTRAINT "FK_9d410fa772a93c0772ff7de9eb8" FOREIGN KEY ("postId") REFERENCES public.posts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT "FK_9fa0373c1451ad384fc6a74aa8c" FOREIGN KEY ("roomId") REFERENCES public.chat_rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.chat_room_participants
    ADD CONSTRAINT "FK_ad730f436d5de09a5bf83cd4a44" FOREIGN KEY ("roomId") REFERENCES public.chat_rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_audio_attachments
    ADD CONSTRAINT "FK_b4ecf16cc8deb7873879f131920" FOREIGN KEY ("ownerId") REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT "FK_e44ddaaa6d058cb4092f83ad61f" FOREIGN KEY ("postId") REFERENCES public.posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT "FK_eae09d4f95afa5ae30c28384607" FOREIGN KEY ("blockerId") REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT "FK_fc6b58e41e9a871dacbe9077def" FOREIGN KEY ("senderId") REFERENCES public.users(id) ON DELETE SET NULL;
`;

export class CreateInitialProductionSchema1796964410000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!queryRunner.isTransactionActive) {
      throw new Error(
        '운영 초기 마이그레이션은 트랜잭션 안에서만 실행할 수 있습니다.',
      );
    }

    // TypeORM이 먼저 만드는 운영용 이력 테이블만 허용한다.
    const rows: unknown = await queryRunner.query(
      `SELECT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS relation
        JOIN pg_catalog.pg_namespace AS namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relkind IN ('r', 'p', 'f', 'v', 'm')
          AND NOT (relation.relkind = 'r' AND relation.relname = $1)
      ) AS has_existing_relations`,
      [PRODUCTION_MIGRATIONS_TABLE],
    );

    const state: unknown =
      Array.isArray(rows) && rows.length === 1 ? rows[0] : undefined;

    if (
      typeof state !== 'object' ||
      state === null ||
      !('has_existing_relations' in state) ||
      state.has_existing_relations !== false
    ) {
      throw new Error(
        '운영 초기 마이그레이션은 빈 DB에서만 실행할 수 있습니다.',
      );
    }

    await queryRunner.query(INITIAL_SCHEMA_SQL);
  }

  // 첫 스키마를 되돌린다는 이유로 운영 데이터를 일괄 삭제하지 않는다.
  public down(): Promise<void> {
    return Promise.reject(
      new Error(
        '운영 초기 스키마는 revert로 삭제할 수 없습니다. 복구 절차를 따르세요.',
      ),
    );
  }
}
