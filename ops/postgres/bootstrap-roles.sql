\set ON_ERROR_STOP on
BEGIN;

-- Run once as the owner of an approved, empty, dedicated Loop database.
SELECT current_database() = :'target_db'
   AND current_database() NOT IN ('postgres', 'template0', 'template1', 'rdsadmin', 'loop_db', 'loop_integration_test')
   AND (SELECT pg_get_userbyid(datdba) = current_user
        FROM pg_catalog.pg_database WHERE datname = current_database())
   AND :'migration_role' ~ '^loop_[a-z0-9_]{1,58}$'
   AND :'app_role' ~ '^loop_[a-z0-9_]{1,58}$'
   AND :'migration_role' <> :'app_role'
   AND NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_roles
     WHERE rolname IN (:'migration_role', :'app_role')
   )
   AND NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_class AS c
     JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'f', 'v', 'm', 'S')
   ) AS bootstrap_target_ok
\gset
\if :bootstrap_target_ok
\else
DO $$ BEGIN
  RAISE EXCEPTION 'Bootstrap requires the approved empty DB, its owner, and two new Loop roles.';
END $$;
\endif

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension AS e
    JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
    WHERE e.extname = 'uuid-ossp' AND n.nspname = 'public'
  ) THEN
    RAISE EXCEPTION 'uuid-ossp must be installed in public.';
  END IF;
END $$;

-- Provision credentials separately. No passwords are stored in repository SQL.
CREATE ROLE :"migration_role" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE :"app_role" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

REVOKE CONNECT, TEMPORARY, CREATE ON DATABASE :"target_db" FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"target_db" TO :"migration_role", :"app_role";
GRANT USAGE, CREATE ON SCHEMA public TO :"migration_role";
GRANT USAGE ON SCHEMA public TO :"app_role";

COMMIT;
