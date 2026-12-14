\set ON_ERROR_STOP on
BEGIN;

-- Run as the migration role after the initial schema has been applied.
SELECT current_database() = :'target_db'
   AND current_database() NOT IN ('postgres', 'template0', 'template1', 'rdsadmin', 'loop_db', 'loop_integration_test')
   AND current_user = :'migration_role'
   AND :'migration_role' ~ '^loop_[a-z0-9_]{1,58}$'
   AND :'app_role' ~ '^loop_[a-z0-9_]{1,58}$'
   AND :'migration_role' <> :'app_role'
   AND NOT pg_has_role(:'app_role', :'migration_role', 'MEMBER')
   AND NOT has_database_privilege(:'app_role', current_database(), 'CREATE,TEMPORARY')
   AND NOT has_schema_privilege(:'app_role', 'public', 'CREATE')
   AND to_regclass('public.loop_schema_migrations') IS NOT NULL AS grant_target_ok
\gset
\if :grant_target_ok
\else
DO $$ BEGIN
  RAISE EXCEPTION 'Run this script only after migration on the approved Loop target with separated roles.';
END $$;
\endif

-- Explicit lists exclude migration history and any unrelated or future tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.attendances,
  public.chat_messages,
  public.chat_room_participants,
  public.chat_rooms,
  public.comments,
  public.coupon_events,
  public.daily_service_stats,
  public.fcm_tokens,
  public.notifications,
  public.post_audio_attachments,
  public.posts,
  public.social_accounts,
  public.user_blocks,
  public.user_coupons,
  public.users
TO :"app_role";

-- USAGE permits nextval for inserts, but does not permit setval.
GRANT USAGE ON SEQUENCE
  public.attendances_id_seq,
  public.chat_messages_id_seq,
  public.chat_room_participants_id_seq,
  public.chat_rooms_id_seq,
  public.comments_id_seq,
  public.coupon_events_id_seq,
  public.daily_service_stats_id_seq,
  public.fcm_tokens_id_seq,
  public.notifications_id_seq,
  public.posts_id_seq,
  public.social_accounts_id_seq,
  public.user_blocks_id_seq,
  public.user_coupons_id_seq,
  public.users_id_seq
TO :"app_role";

COMMIT;
