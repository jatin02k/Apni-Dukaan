-- Minimal Supabase API contracts for a fresh, standalone PostgreSQL test cluster only.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key, email text, aud text, role text, created_at timestamptz, updated_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as
  $$select nullif(current_setting('request.jwt.claims',true),'')::jsonb$$;
create function auth.uid() returns uuid language sql stable as
  $$select (auth.jwt()->>'sub')::uuid$$;
grant usage on schema auth to anon, authenticated;
-- Model a hosted migration role that can reference Auth but cannot delegate it.
create role kirana_migrator nologin createrole;
grant create on database postgres to kirana_migrator;
grant create on schema public to kirana_migrator;
grant usage on schema auth to kirana_migrator;
grant references on auth.users to kirana_migrator;
-- Simulate a project that auto-grants new public tables to both API roles.
alter default privileges for role kirana_migrator in schema public grant all on tables to anon, authenticated;
alter default privileges for role kirana_migrator in schema public grant execute on functions to anon, authenticated;
