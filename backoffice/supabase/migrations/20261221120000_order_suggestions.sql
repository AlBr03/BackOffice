-- The raw column filter runs before splitting multi-recipient email fields.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
begin;
set local search_path = pg_catalog, public, extensions;
create index if not exists orders_club_name_trgm on public.orders using gin (club_name gin_trgm_ops);
create index if not exists orders_customer_email_trgm on public.orders using gin (customer_email gin_trgm_ops);
create index if not exists orders_accepted_by_trgm on public.orders using gin (accepted_by gin_trgm_ops);
create index if not exists orders_supplier_trgm on public.orders using gin (supplier gin_trgm_ops);

create or replace function public.order_suggestions(p_field text, p_query text)
returns table (suggestion text)
language plpgsql stable security invoker
set search_path = pg_catalog
as $$
declare
  needle text := lower(btrim(p_query));
  pattern text;
begin
  if auth.uid() is null or coalesce(needle, '') = ''
     or p_field is null or p_field not in ('club_name','customer_email','accepted_by','supplier')
  then return; end if;

  pattern := '%' || replace(replace(replace(needle, '!', '!!'), '%', '!%'), '_', '!_') || '%';

  -- Quote the allowlisted identifier and bind all user text separately.
  -- Apply the current helper even on installations with older permissive policies.
  return query execute format($query$
    with candidates as (
      select o.id, o.created_at, btrim(part, E' \t\n\r\f\013') as val
      from public.orders o
      cross join lateral unnest(
        case when $3 then string_to_array(o.%1$I, ',') else array[o.%1$I] end
      ) as parts(part)
      where o.%1$I ilike $1 escape '!'
        and app_private.can_select_order(o.store_id, o.has_print)
    )
    select (array_agg(val order by created_at desc, id, val))[1]
    from candidates
    where strpos(lower(val), $2) > 0
      and val ~ '[^[:space:]]'
      and (not $3 or (
        length(val) <= 254 and length(split_part(val, '@', 1)) <= 64
        and val ~ '^[a-zA-Z0-9!#$%%&''*+/=?^_`{|}~-]+(\.[a-zA-Z0-9!#$%%&''*+/=?^_`{|}~-]+)*@[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$'
      ))
    group by lower(val)
    order by starts_with(lower(val), $2) desc, count(distinct id) desc,
             max(created_at) desc, lower(val)
    limit 8
  $query$, p_field) using pattern, needle, p_field = 'customer_email';
end;
$$;

revoke all on function public.order_suggestions(text,text) from public, anon;
grant execute on function public.order_suggestions(text,text) to authenticated;
commit;
