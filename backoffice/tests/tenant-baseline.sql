-- Disposable PostgreSQL only. No Supabase connection or production data.
\set ON_ERROR_STOP on
do $$ begin
 if current_user <> 'dev_admin' or current_database() not like 'it_test_%' or inet_server_addr() <> '127.0.0.1' then raise exception 'local test cluster required'; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key,email text, raw_app_meta_data jsonb, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated,anon,service_role;
create schema storage;
create table storage.objects(bucket_id text,name text);
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant all on storage.objects to authenticated;
\ir ../../backoffice-demo-import-20261209.sql
\ir ../../backoffice-demo-storage-policies.sql
\ir ../supabase/migrations/20261209180000_protect_administrator_accounts.sql
\ir ../supabase/migrations/20261221120000_order_suggestions.sql
