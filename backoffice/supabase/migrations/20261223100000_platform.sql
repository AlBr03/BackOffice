begin;
set local lock_timeout='5s';
alter table public.partner_email_settings add column sending_enabled boolean not null default true;
create table public.partner_setup(
 partner_id uuid primary key references public.partners,
 contact_name text, contact_email text, company_info text check(length(company_info)<=1000),
 domain_checked_at timestamptz, activated_at timestamptz
);
create table public.partner_domains(
 slug text primary key, partner_id uuid not null references public.partners
);
create table public.partner_invites(
 id uuid primary key default gen_random_uuid(), partner_id uuid not null references public.partners,
 email text not null unique check(email=lower(email)), full_name text not null check(length(full_name) between 1 and 120),
 user_id uuid unique, state text not null default 'pending' check(state in ('pending','sent','failed','revoked')),
 updated_at timestamptz not null default now(),
 foreign key(partner_id,user_id) references public.partner_memberships(partner_id,user_id)
);
create index invites_partner on public.partner_invites(partner_id);
create index platform_activity on public.platform_audit(partner_id,created_at desc);
alter table public.platform_audit add column metadata jsonb not null default '{}';
do $$declare t text; begin
 foreach t in array array['partner_setup','partner_domains','partner_invites'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update on public.%I to service_role',t);
 end loop;
end$$;
insert into public.partner_domains select subdomain,id from public.partners;
insert into public.partner_setup(partner_id,activated_at) select id,case when active then now() end from public.partners;

create function app_private.reserve_partner_host() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.subdomain in ('admin','www','api','auth','app','static','mail','smtp','ftp','support','status','cdn','assets','login','platform','dashboard','localhost','intertex','webmail') then
   raise exception 'Gereserveerd subdomein'; end if;
 insert into public.partner_domains values(new.subdomain,new.id) on conflict do nothing;
 if not exists(select from public.partner_domains where slug=new.subdomain and partner_id=new.id) then
   raise exception 'Subdomein bezet'; end if;
 if tg_op='INSERT' then
   insert into public.partner_setup(partner_id,activated_at) values(new.id,case when new.active then now() end);
 else
   update public.partner_setup set domain_checked_at=case when old.subdomain=new.subdomain then domain_checked_at end,
     activated_at=case when new.active then coalesce(activated_at,now()) else activated_at end where partner_id=new.id;
 end if;
 return new;
end $$;
create trigger reserve_host after insert or update of subdomain,active on public.partners
 for each row execute function app_private.reserve_partner_host();

create function app_private.separate_operator() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,0));
 if tg_table_name='platform_admins' then
  if exists(select from public.partner_memberships where user_id=new.user_id) then raise exception 'Partneraccount'; end if;
 elsif exists(select from public.platform_admins where user_id=new.user_id) then raise exception 'Platformaccount'; end if;
 return new;
end $$;
create trigger separate_admin before insert or update of user_id on public.platform_admins for each row execute function app_private.separate_operator();
create trigger separate_member before insert or update of user_id on public.partner_memberships for each row execute function app_private.separate_operator();

create function public.platform_provision(p_actor uuid,p_name text,p_slug text,p_contact text,p_email text,
 p_info text,p_brand text,p_color text,p_admin text,p_admin_email text,p_store text)
 returns uuid language plpgsql security invoker set search_path='' as $$
declare pid uuid;
begin
 if not exists(select from public.platform_admins where user_id=p_actor and active)
 or p_color !~ '^#[a-fA-F0-9]{6}$' or length(trim(p_contact)) not between 1 and 120
 or length(trim(p_store)) not between 1 and 120 or length(trim(p_brand)) not between 1 and 120
 then raise insufficient_privilege; end if;
 insert into public.partners(name,subdomain) values(p_name,p_slug) returning id into pid;
 update public.partner_setup set contact_name=p_contact,contact_email=p_email,company_info=p_info where partner_id=pid;
 update public.business_settings set settings=jsonb_build_object('company',jsonb_build_object('name',p_brand,'brandColor',p_color)) where partner_id=pid;
 insert into public.stores(partner_id,name) values(pid,p_store);
 update public.partner_email_settings set sending_enabled=false,sender_name=p_brand where partner_id=pid;
 insert into public.partner_invites(partner_id,email,full_name) values(pid,p_admin_email,p_admin);
 insert into public.platform_audit(actor,partner_id,action,metadata) values(p_actor,pid,'saved:create',jsonb_build_object('slug',p_slug));
 return pid;
end $$;

-- Existing identities are never claimed by e-mail alone. A retried Auth creation must
-- carry the private app_metadata marker for this exact provisioning operation.
create function public.platform_attach(p_actor uuid,p_partner uuid,p_invite uuid)
 returns uuid language plpgsql security definer set search_path='' as $$
declare invitation public.partner_invites; uid uuid;
begin
 if not exists(select from public.platform_admins where user_id=p_actor and active) then raise insufficient_privilege; end if;
 select * into strict invitation from public.partner_invites where id=p_invite and partner_id=p_partner and state<>'revoked' for update;
 select u.id into uid from auth.users u where lower(u.email)=invitation.email
   and u.raw_app_meta_data->>'intertex_invitation'=p_invite::text;
 if uid is null then return null; end if;
 if invitation.user_id is null then
  insert into public.profiles(id,partner_id,full_name,role) values(uid,p_partner,invitation.full_name,'admin');
  update public.partner_invites set user_id=uid where id=p_invite;
 elsif invitation.user_id<>uid then raise insufficient_privilege; end if;
 if not exists(select from public.partner_memberships where partner_id=p_partner and user_id=uid and active and role='admin')
 then raise insufficient_privilege; end if;
 return uid;
end $$;

create function public.platform_overview(p_actor uuid) returns table(
 id uuid,name text,subdomain text,active boolean,created_at timestamptz, activated_at timestamptz,domain_checked_at timestamptz,
 members bigint,admins bigint,orders bigint,last_order timestamptz,last_mail timestamptz,sending boolean,verified boolean,failed boolean
) language sql stable security invoker set search_path='' as $$
 select p.id,p.name,p.subdomain,p.active,p.created_at,s.activated_at,s.domain_checked_at,
 (select count(*) from public.partner_memberships m where m.partner_id=p.id),
 (select count(*) from public.partner_memberships m where m.partner_id=p.id and m.active and m.role='admin'),
 (select count(*) from public.orders o where o.partner_id=p.id),
 (select max(o.updated_at) from public.orders o where o.partner_id=p.id),
 (select max(l.created_at) from public.email_delivery_log l where l.partner_id=p.id and l.status in ('accepted','delivered')),
 e.sending_enabled,(e.verified_at is not null or e.use_central),
 exists(select from public.partner_invites i where i.partner_id=p.id and i.state='failed')
 from public.partners p join public.partner_setup s on s.partner_id=p.id join public.partner_email_settings e on e.partner_id=p.id
 where exists(select from public.platform_admins a where a.user_id=p_actor and a.active)
$$;
revoke all on function public.platform_provision,public.platform_attach,public.platform_overview from public,anon,authenticated;
grant execute on function public.platform_provision,public.platform_attach,public.platform_overview to service_role;
commit;
