begin;
set local lock_timeout='5s';
lock table public.partners, public.orders in share row exclusive mode;
create table public.partner_numbers(
 partner_id uuid primary key references public.partners,
 next_number integer not null default 100000 check(next_number between 100000 and 1000000)
);
alter table public.partner_numbers enable row level security;
revoke all on public.partner_numbers from public,anon,authenticated;
grant select,update(next_number) on public.partner_numbers to service_role;
insert into public.partner_numbers
 select p.id,coalesce(max(o.order_number::integer)+1,100000)
 from public.partners p left join public.orders o on o.partner_id=p.id and o.order_number ~ '^[1-9][0-9]{5}$'
 group by p.id;
create function app_private.init_numbers() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.partner_numbers(partner_id) values(new.id);
 return new;
end $$;
revoke all on function app_private.init_numbers() from public,anon,authenticated;
create trigger init_numbers after insert on public.partners for each row execute function app_private.init_numbers();

alter table public.orders add constraint orders_partner_number_unique unique(partner_id,order_number);
alter table public.orders drop constraint orders_order_number_key;
drop index public.orders_six_digit_number_unique;

create or replace function app_private.assign_order_number() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- Serialize retries with the first insert before checking the idempotency key.
 if new.submission_id is not null then
  perform 1 from public.partner_numbers where partner_id=new.partner_id for update;
  select order_number into new.order_number from public.orders
   where partner_id=new.partner_id and created_by=new.created_by and submission_id=new.submission_id;
  if found then return new; end if;
 end if;
 update public.partner_numbers set next_number=next_number+1
 where partner_id=new.partner_id and next_number<=999999
 returning (next_number-1)::text into new.order_number;
 if not found then raise exception 'Geen ordernummers beschikbaar' using errcode='54000'; end if;
 return new;
end $$;
commit;
