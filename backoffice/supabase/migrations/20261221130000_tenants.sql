-- Single-organization upgrade only. A nonempty installation requires an explicit mapping.
begin;
create table public.partners(
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) between 1 and 120),
 subdomain text unique not null check(subdomain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' and subdomain not in ('www','admin','api','mail','auth','app','static')),
 logo_path text, active boolean not null default false, created_at timestamptz default now(), updated_at timestamptz default now()
);
create table public.platform_admins(user_id uuid primary key references auth.users, active boolean not null default true);
create table public.platform_audit(id bigint generated always as identity primary key, actor uuid, action text not null, partner_id uuid, created_at timestamptz default now());
create table public.partner_memberships(
 user_id uuid primary key references auth.users on delete cascade, partner_id uuid not null references public.partners,
 role text not null, store_id uuid, active boolean not null default true, unique(partner_id,user_id)
);
create function app_private.tenant() returns uuid language sql stable security definer set search_path='' as $$
 select m.partner_id from public.partner_memberships m join public.partners p on p.id=m.partner_id
 where m.user_id=auth.uid() and m.active and p.active
 and p.subdomain = (nullif(current_setting('request.headers',true),'')::jsonb->>'x-intertex-partner')
$$;
revoke all on function app_private.tenant() from public;
grant execute on function app_private.tenant() to authenticated, service_role;
do $$
declare t text; legacy uuid; slug text := nullif(current_setting('intertex.legacy_slug',true),'');
begin
 if slug is not null then
  insert into public.partners(name,subdomain) values(coalesce(current_setting('intertex.legacy_name',true),slug),slug) returning id into legacy;
 end if;
 foreach t in array array['stores','profiles','orders','business_settings','dropdown_settings','settings_history',
  'order_files','order_items','order_activity_log','order_conversations','order_messages','order_conversation_reads','notification_read_state','user_preferences'] loop
  execute format('alter table public.%I add column partner_id uuid references public.partners',t);
  if legacy is not null then
   -- Avoid firing historical business triggers during ownership backfill.
   execute format('alter table public.%I disable trigger user',t);
   execute format('update public.%I set partner_id=$1',t) using legacy;
   execute format('alter table public.%I enable trigger user',t);
  end if;
  execute format('alter table public.%I alter column partner_id set not null, alter column partner_id set default app_private.tenant(), enable row level security',t);
  execute format('create index on public.%I(partner_id)',t);
  execute format('revoke all on public.%I from anon, public',t);
  execute format('revoke truncate,trigger,references on public.%I from authenticated',t);
  execute format('create policy tenant_boundary on public.%I as restrictive for all to authenticated using (partner_id=(select app_private.tenant())) with check(partner_id=(select app_private.tenant()))',t);
 end loop;
end $$;
alter table public.stores drop constraint stores_name_key, add unique(partner_id,name), add unique(partner_id,id);
alter table public.business_settings drop constraint business_settings_pkey, add primary key(partner_id,id);
alter table public.dropdown_settings drop constraint dropdown_settings_pkey, add primary key(partner_id,id);
alter table public.orders add unique(partner_id,id),
 drop constraint orders_store_id_fkey, add constraint orders_store_id_fkey foreign key(partner_id,store_id) references public.stores(partner_id,id);
alter table public.profiles add unique(partner_id,id), drop constraint profiles_store_id_fkey,
 add constraint profiles_store_id_fkey foreign key(partner_id,store_id) references public.stores(partner_id,id) on delete set null (store_id);
alter table public.partner_memberships add foreign key(partner_id,store_id) references public.stores(partner_id,id) on delete set null (store_id);
insert into public.partner_memberships(user_id,partner_id,role,store_id) select id,partner_id,role,store_id from public.profiles;
-- Profiles are the existing role editor. Only this trigger can project roles into memberships.
create function app_private.sync_membership() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  update public.partner_memberships set active=false where user_id=old.id;
  return old;
 end if;
 if tg_op='UPDATE' and (old.partner_id<>new.partner_id or old.id<>new.id) then raise exception 'Immutable identity'; end if;
 insert into public.partner_memberships(user_id,partner_id,role,store_id) values(new.id,new.partner_id,new.role,new.store_id)
 on conflict(user_id) do update set role=excluded.role,store_id=excluded.store_id
 where partner_memberships.partner_id=excluded.partner_id;
 if not found then raise exception 'Invalid membership'; end if;
 return new;
end $$;
create trigger sync_membership after insert or update or delete on public.profiles for each row execute function app_private.sync_membership();
-- No client-created memberships or global account deletion.
drop policy if exists dropdown_settings_read on public.dropdown_settings;
create policy dropdown_settings_read on public.dropdown_settings for select to authenticated using (true);
drop policy if exists profiles_office_insert on public.profiles;
drop policy if exists profiles_office_delete on public.profiles;
drop policy if exists "profiles readable by signed in users" on public.profiles;
drop policy if exists "office and admin can delete orders" on public.orders;
drop policy if exists "store users and admins can create orders" on public.orders;
drop policy if exists "store users and admins can update allowed orders" on public.orders;
drop policy if exists "users can read allowed orders" on public.orders;
drop policy if exists "users can add allowed activity logs" on public.order_activity_log;
drop policy if exists "users can add allowed order files" on public.order_files;
drop policy if exists "users can read allowed activity logs" on public.order_activity_log;
drop policy if exists "users can read allowed order files" on public.order_files;
revoke insert,delete on public.profiles from authenticated;
revoke execute on function public.delete_own_administrator_account() from public,authenticated,anon;
revoke execute on function public.public_business_details() from public,authenticated,anon,service_role;
create policy protect_admin_grants on public.profiles as restrictive for update to authenticated
 using (role<>'admin' or id=auth.uid()) with check(role<>'admin' or app_private.current_user_role()='admin');
-- Keep relationships unambiguous for PostgREST embedded selects.
do $$ declare t text;
begin
 foreach t in array array['order_items','order_files','order_activity_log','order_conversations'] loop
  execute format('alter table public.%I drop constraint %I, add foreign key(partner_id,order_id) references public.orders(partner_id,id) on delete cascade',t,t||'_order_id_fkey');
 end loop;
end $$;
alter table public.order_conversations add unique(partner_id,order_id), drop constraint order_conversations_assigned_user_fkey,
 add foreign key(partner_id,assigned_user) references public.profiles(partner_id,id) on delete set null (assigned_user);
alter table public.order_messages drop constraint order_messages_order_id_fkey,
 add foreign key(partner_id,order_id) references public.order_conversations(partner_id,order_id) on delete cascade;
alter table public.order_conversation_reads drop constraint order_conversation_reads_order_id_fkey,
 add foreign key(partner_id,order_id) references public.order_conversations(partner_id,order_id) on delete cascade;
-- Service-side conversation inserts derive ownership from the locked parent.
create function app_private.child_owner() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.partner_id is null then select partner_id into new.partner_id from public.orders where id=new.order_id; end if;
 return new;
end $$;
do $$ declare t text; item text[];
begin
 foreach t in array array['order_conversations','order_messages','order_conversation_reads','order_activity_log'] loop
  execute format('create trigger child_owner before insert on public.%I for each row execute function app_private.child_owner()',t);
 end loop;
 foreach item slice 1 in array array[['notification_read_state','user_id'],['user_preferences','user_id'],['order_conversation_reads','user_id'],['order_messages','sender_id'],['order_files','uploaded_by'],['order_activity_log','performed_by'],['orders','created_by'],['settings_history','actor'],['business_settings','updated_by'],['dropdown_settings','updated_by']] loop
  execute format('alter table public.%I add foreign key(partner_id,%I) references public.partner_memberships(partner_id,user_id) deferrable initially deferred',item[1],item[2]);
 end loop;
 foreach t in array array['partners','platform_admins','platform_audit','partner_memberships'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
grant select on public.partners to authenticated;
create policy own_partner on public.partners for select to authenticated using(id=app_private.tenant());
create or replace function app_private.audit_settings_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.settings_history(partner_id,setting_type,version,actor,previous_snapshot,snapshot)
 values(new.partner_id,case when tg_table_name='business_settings' then 'business' else 'dropdowns' end,new.version,auth.uid(),to_jsonb(old),to_jsonb(new));
 return new;
end $$;
-- Patch the installed workflow without losing its custom required-field rules.
do $$ declare definition text;
begin
 definition:=pg_get_functiondef('app_private.enforce_order_required_fields()'::regprocedure);
 if position('where id = 1' in definition)=0 then raise exception 'Review required-fields trigger first'; end if;
 execute replace(definition,'where id = 1','where id = 1 and partner_id=new.partner_id');
 definition:=pg_get_functiondef('app_private.conversation_actor_allowed(uuid,uuid)'::regprocedure);
 if position('p.id = p_actor' in definition)=0 then raise exception 'Review conversation permissions'; end if;
 execute replace(definition,'p.id = p_actor','p.id = p_actor and p.partner_id=o.partner_id and exists(select from public.partner_memberships m where m.user_id=p.id and m.active and m.partner_id=o.partner_id)');
end $$;
-- Storage requests cannot rely on a custom REST header; use the unique active membership.
create function app_private.allowed_object(path text, deleting boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.orders o join public.partner_memberships m on m.partner_id=o.partner_id
 join public.partners p on p.id=o.partner_id where m.user_id=auth.uid() and m.active and p.active
 and split_part(path,'/',1)=o.id::text and path !~ '(^|/)[.]{1,2}(/|$)'
 and case when deleting then app_private.is_office_like_user() else app_private.can_select_order(o.store_id,o.has_print) end)
$$;
revoke all on function app_private.allowed_object(text,boolean) from public;
grant execute on function app_private.allowed_object(text,boolean) to authenticated;
alter table public.order_files add constraint order_path check(split_part(file_path,'/',1)=order_id::text and file_path !~ '(^|/)[.]{1,2}(/|$)') not valid;
alter table public.order_files validate constraint order_path;
drop policy if exists print_files_office_delete on storage.objects;
drop policy if exists print_files_authenticated_select on storage.objects;
drop policy if exists print_files_authenticated_insert on storage.objects;
create policy tenant_files on storage.objects as restrictive for all to authenticated
 using(bucket_id<>'print-files' or app_private.allowed_object(name,false)) with check(bucket_id<>'print-files' or app_private.allowed_object(name,false));
create policy tenant_file_delete on storage.objects for delete to authenticated using(bucket_id='print-files' and app_private.allowed_object(name,true));
create policy tenant_file_read on storage.objects for select to authenticated using(bucket_id='print-files' and app_private.allowed_object(name,false));
create policy tenant_file_add on storage.objects for insert to authenticated with check(bucket_id='print-files' and app_private.allowed_object(name,false));
create policy tenant_deny_anon_files on storage.objects as restrictive for all to anon
 using(bucket_id<>'print-files') with check(bucket_id<>'print-files');
create function public.recovery_allowed(p_slug text,p_email text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from auth.users u where lower(u.email)=lower(p_email) and
 ((p_slug='admin' and exists(select from public.platform_admins a where a.user_id=u.id and a.active)) or
 exists(select from public.partner_memberships m join public.partners p on p.id=m.partner_id
 where m.user_id=u.id and p.subdomain=p_slug and m.active and p.active)))
$$;
revoke all on function public.recovery_allowed(text,text) from public,anon,authenticated;
grant execute on function public.recovery_allowed(text,text) to service_role;
commit;
