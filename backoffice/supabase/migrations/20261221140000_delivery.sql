begin;
create table public.partner_email_settings(
 partner_id uuid primary key references public.partners,
 notification_email text, additional_notification_emails text[] not null default '{}',
 sender_name text not null check(length(sender_name) between 1 and 120 and sender_name !~ '[[:cntrl:]<>"]'),
 sender_email text, reply_to text, provider text not null default 'resend' check(provider in ('resend','smtp','microsoft-graph')),
 domain_id text unique, verified_domain text unique, verified_at timestamptz,
 enabled_events text[] not null default '{partner_created}', enabled boolean not null default false,
 use_central boolean not null default false,
 check (verified_at is null or (sender_email is not null and verified_domain is not null and lower(split_part(sender_email,'@',2))=verified_domain))
);
create table public.email_outbox(
 id uuid primary key default gen_random_uuid(), partner_id uuid not null references public.partners,
 order_id uuid not null, event_type text not null, event_key text not null,
 payload jsonb, status text not null default 'pending' check(status in ('pending','processing','retry','accepted','failed','blocked','skipped','expanded','mock')),
 attempts integer not null default 0, available_at timestamptz not null default now(), lease uuid, locked_until timestamptz,
 created_at timestamptz not null default now(), unique(partner_id,event_key),unique(partner_id,id),
 foreign key(partner_id,order_id) references public.orders(partner_id,id) on delete cascade
);
create index email_due on public.email_outbox(available_at) where status in ('pending','processing','retry');
create table public.email_delivery_log(
 id uuid primary key default gen_random_uuid(), partner_id uuid not null references public.partners,
 outbox_id uuid, event_type text not null, status text not null, attempt integer not null,
 provider_message_id text, provider_event_id text unique, detail text, created_at timestamptz default now(),
 foreign key(partner_id,outbox_id) references public.email_outbox(partner_id,id) on delete set null (outbox_id)
);
create index delivery_provider on public.email_delivery_log(provider_message_id);
create index delivery_partner on public.email_delivery_log(partner_id,created_at desc);
do $$ declare t text;
begin
 foreach t in array array['partner_email_settings','email_outbox','email_delivery_log'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
create function app_private.seed_partner() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.partner_email_settings(partner_id,sender_name) values(new.id,new.name);
 insert into public.business_settings(partner_id,id,settings) values(new.id,1,jsonb_build_object('company',jsonb_build_object('name',new.name)));
 insert into public.dropdown_settings(partner_id,id) values(new.id,1);
 return new;
end $$;
create trigger seed_partner after insert on public.partners for each row execute function app_private.seed_partner();
insert into public.partner_email_settings(partner_id,sender_name) select id,name from public.partners;
insert into public.business_settings(partner_id,id) select id,1 from public.partners on conflict do nothing;
insert into public.dropdown_settings(partner_id,id) select id,1 from public.partners on conflict do nothing;

alter table public.orders add column submission_id uuid, add unique(partner_id,created_by,submission_id);
revoke insert on public.orders from authenticated;
create function app_private.protect_order_identity() returns trigger language plpgsql set search_path='' as $$
begin
 if new.id <> old.id or new.partner_id <> old.partner_id or new.order_number <> old.order_number
    or new.submission_id is distinct from old.submission_id or new.tracking_token is distinct from old.tracking_token
 then raise exception 'Immutable order identity'; end if;
 return new;
end $$;
create trigger immutable_order_identity before update on public.orders for each row execute function app_private.protect_order_identity();
create function public.submit_order(p_order jsonb,p_items jsonb,p_submission uuid) returns uuid
 language plpgsql security definer set search_path='' as $$
declare tenant uuid:=app_private.tenant(); actor uuid:=auth.uid(); o public.orders; result uuid;
begin
 if tenant is null or p_submission is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<1
 then raise exception 'Invalid submission'; end if;
 o:=jsonb_populate_record(null::public.orders,p_order);
 if not exists(select from public.stores where id=o.store_id and partner_id=tenant)
    or not coalesce(app_private.can_manage_order(o.store_id),false) then raise insufficient_privilege; end if;
 insert into public.orders(partner_id,created_by,submission_id,store_id,club_name,accepted_by,wefact_reference,
 wefact_quote_reference,wefact_quote_url,wefact_invoice_reference,wefact_invoice_url,logo_action,
 article_order_responsibility,supplier,article_out_of_stock,expected_article_delivery_date,article_delivery_reminder_days_before,
 print_supplier,customer_email,product_description,print_instructions,quantity,has_print,article_status,print_status,status,deadline,delivery_date,notes)
 values(tenant,actor,p_submission,o.store_id,o.club_name,o.accepted_by,o.wefact_reference,
 o.wefact_quote_reference,o.wefact_quote_url,o.wefact_invoice_reference,o.wefact_invoice_url,o.logo_action,
 coalesce(o.article_order_responsibility,'order_manager'),o.supplier,coalesce(o.article_out_of_stock,false),o.expected_article_delivery_date,coalesce(o.article_delivery_reminder_days_before,2),
 o.print_supplier,o.customer_email,o.product_description,o.print_instructions,o.quantity,coalesce(o.has_print,false),'new',o.print_status,'new',o.deadline,o.delivery_date,o.notes)
 on conflict(partner_id,created_by,submission_id) do nothing returning id into result;
 if result is null then
  select id into result from public.orders where partner_id=tenant and created_by=actor and submission_id=p_submission;
  return result;
 end if;
 insert into public.order_items(partner_id,order_id,product,quantity,product_code,size,supplier_available_date,personalisation)
 select tenant,result,i.product,i.quantity,i.product_code,i.size,i.supplier_available_date,i.personalisation
 from jsonb_populate_recordset(null::public.order_items,p_items) i;
 insert into public.order_activity_log(partner_id,order_id,action_type,description,new_status,performed_by)
 values(tenant,result,'created',case when o.has_print then 'Order aangemaakt met printwerk' else 'Order aangemaakt' end,'new',actor);
 insert into public.email_outbox(partner_id,order_id,event_type,event_key) values(tenant,result,'expand_created','created:'||result);
 return result;
end $$;
revoke all on function public.submit_order from public,anon;
grant execute on function public.submit_order to authenticated;

create function public.claim_mail() returns setof public.email_outbox language sql set search_path='' as $$
 update public.email_outbox b set attempts=b.attempts+1,status='processing',lease=gen_random_uuid(),locked_until=now()+interval '5 minutes'
 where id in (select q.id from public.email_outbox q join public.partners p on p.id=q.partner_id and p.active
 where (q.status in ('pending','retry') and q.available_at<=now()) or (q.status='processing' and q.locked_until<now())
 order by q.available_at limit 1 for update of q skip locked) returning b.*
$$;
create function public.finish_mail(p_id uuid,p_lease uuid,p_status text,p_provider text,p_detail text)
 returns boolean language plpgsql set search_path='' as $$
declare b public.email_outbox;
begin
 update public.email_outbox set status=p_status,lease=null,locked_until=null,
  available_at=now()+make_interval(mins=>(array[1,5,15,60,360])[least(attempts,5)]),
  payload=case when p_status in ('accepted','mock','skipped') then null else payload end
 where id=p_id and lease=p_lease and status='processing' returning * into b;
 if not found then return false; end if;
 insert into public.email_delivery_log(partner_id,outbox_id,event_type,status,attempt,provider_message_id,detail)
 values(b.partner_id,b.id,b.event_type,b.status,b.attempts,p_provider,p_detail);
 return true;
end $$;
revoke all on function public.claim_mail(), public.finish_mail(uuid,uuid,text,text,text) from public,authenticated,anon;
grant execute on function public.claim_mail(), public.finish_mail(uuid,uuid,text,text,text) to service_role;
create function public.active_staff_address(p_partner uuid,p_email text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from auth.users u join public.partner_memberships m on m.user_id=u.id
 where m.active and m.role<>'pending' and m.partner_id=p_partner and lower(u.email)=lower(p_email))
$$;
revoke all on function public.active_staff_address(uuid,text) from public,anon,authenticated;
grant execute on function public.active_staff_address(uuid,text) to service_role;
commit;
