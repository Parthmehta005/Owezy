-- The parts of a Supabase project that Owezy's migrations and tests rely on,
-- for the throwaway Postgres made by scripts/db-test-local.mjs. NEVER run this
-- on a real project. Run as the superuser (supabase_admin), before migrations.
--
-- What matters is that permissions behave as on Supabase, or the security
-- tests would pass for the wrong reason:
-- * `postgres`, which runs migrations and owns the tables, is not a superuser.
-- * New tables and functions in public are open to anon and authenticated by
--   default, so a migration that forgets to revoke them fails the tests.

create role postgres login createdb createrole bypassrls;
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
grant anon, authenticated, service_role to postgres;
alter database owezy_test owner to postgres;

create schema extensions;
grant usage on schema extensions to postgres, anon, authenticated, service_role;
create extension pgcrypto with schema extensions;
create extension pgtap with schema extensions;
alter database owezy_test set search_path = "$user", public, extensions;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to postgres, anon, authenticated, service_role;
create table auth.users (
  id uuid primary key,
  email varchar(255),
  raw_user_meta_data jsonb,
  created_at timestamptz,
  updated_at timestamptz
);
grant all on auth.users to postgres;

-- Same rule as Supabase's: the signed-in user's id, from the request's JWT.
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;
