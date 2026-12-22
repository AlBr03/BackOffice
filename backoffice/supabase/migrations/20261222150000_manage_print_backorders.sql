begin;
do $$
begin
  if exists (select from information_schema.columns where table_schema='public'
    and table_name in ('orders','order_items') and column_name='partner_id') then
    raise exception 'Alleen voor het winkelschema op main.';
  end if;
end $$;

-- Limit the print role to backorder fields on an existing, accessible print line.
create or replace function public.manage_print_backorder(
  p_order uuid, p_item uuid, p_quantity integer, p_date date, p_note text, p_previous jsonb
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or app_private.current_user_role() is distinct from 'print' then
    raise exception 'Geen toegang.' using errcode='42501';
  end if;
  perform 1 from public.orders o
    where o.id=p_order and o.has_print and app_private.can_select_order(o.store_id,o.has_print)
      and o.status <> 'completed' and o.article_status is distinct from 'completed'
    for update;
  if not found then
    raise exception 'Geen toegang tot een open printorder.' using errcode='42501';
  end if;
  update public.order_items
    set backorder_quantity=p_quantity,
        backorder_date=case when p_quantity>0 then p_date end,
        backorder_note=case when p_quantity>0 then nullif(btrim(p_note),'') end
    where id=p_item and order_id=p_order
      and jsonb_build_array(backorder_quantity,backorder_date,backorder_note)=p_previous
      and p_quantity between 0 and quantity and coalesce(length(p_note),0)<=250;
  if not found then
    raise exception 'Controleer het aantal en vernieuw de order. De nalevering kan inmiddels gewijzigd zijn.';
  end if;
  -- A closed or fully outstanding order has no partially ready portion.
  update public.orders o set partial_ready=false
    where o.id=p_order and o.partial_ready and not exists (
      select from public.order_items i where i.order_id=o.id
      having sum(i.backorder_quantity)>0 and sum(i.backorder_quantity)<sum(i.quantity)
    );
end $$;
revoke all on function public.manage_print_backorder(uuid,uuid,integer,date,text,jsonb) from public, anon;
grant execute on function public.manage_print_backorder(uuid,uuid,integer,date,text,jsonb) to authenticated;
commit;
