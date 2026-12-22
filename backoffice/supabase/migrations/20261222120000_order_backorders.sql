begin;
set local lock_timeout = '5s';

-- This RPC matches the store-based schema on main. Never replace the tenant RPC.
do $$
begin
  if exists (select from information_schema.columns where table_schema='public'
             and table_name in ('orders','order_items') and column_name='partner_id') then
    raise exception 'Deze migratie is alleen bedoeld voor het winkelschema op main.';
  end if;
end $$;

alter table public.orders add column partial_ready boolean not null default false;
alter table public.order_items
  add column backorder_quantity integer not null default 0,
  add column backorder_date date,
  add column backorder_note text,
  add constraint order_items_backorder_valid check (
    backorder_quantity between 0 and quantity and char_length(backorder_note) <= 250
    and (backorder_quantity > 0 or (backorder_date is null and backorder_note is null))
  );
create index order_items_pending on public.order_items(order_id) where backorder_quantity > 0;

-- Serialize completion and line changes on the parent. RLS stays in force.
create function app_private.check_backorder() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare parent public.orders;
begin
  if tg_table_name = 'orders' then
    if (new.article_status='completed' or new.status='completed') and exists (
      select from public.order_items where order_id=new.id and backorder_quantity>0
    ) then raise exception 'Verwerk eerst alle openstaande naleveringen.' using errcode='23514'; end if;
  elsif new.backorder_quantity > 0 then
    select * into parent from public.orders where id=new.order_id for update;
    if not found then raise exception 'Geen toegang tot deze order.' using errcode='42501'; end if;
    if parent.status='completed' or parent.article_status='completed' then
      raise exception 'Heropen de order voordat je een nalevering toevoegt.' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function app_private.check_backorder() from public;
create trigger check_backorder_completion before update of article_status,status on public.orders
  for each row execute function app_private.check_backorder();
create trigger check_backorder_line before insert or update on public.order_items
  for each row execute function app_private.check_backorder();

create or replace function public.replace_order_items(p_order_id uuid, p_items jsonb, p_changes jsonb default '{}'::jsonb)
returns void language plpgsql security invoker set search_path = pg_catalog, public as $$
declare item jsonb; changed public.orders; previous_items jsonb; incoming_items jsonb; matched_id uuid; used_ids uuid[] := '{}';
begin
  if auth.uid() is null or not exists (
    select 1 from public.orders o where o.id = p_order_id
      and app_private.can_manage_order(o.store_id)
  ) then raise exception 'Geen toegang tot deze order.' using errcode = '42501'; end if;
  select * into changed from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order niet gevonden.'; end if;
  -- Compare the original open lines under the order lock, including duplicate sizes.
  if coalesce(p_changes->'previous_backorders','{}'::jsonb) is distinct from (
    select coalesce(jsonb_object_agg(id,jsonb_build_array(backorder_quantity,backorder_date,backorder_note)), '{}'::jsonb)
    from public.order_items where order_id=p_order_id and backorder_quantity>0
  ) then raise exception 'De naleveringen zijn gewijzigd. Vernieuw de order en probeer opnieuw.'; end if;
  changed := jsonb_populate_record(changed, p_changes);
  if not app_private.can_manage_order(changed.store_id) then
    raise exception 'Geen toegang tot de gekozen winkel.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Vul minimaal een productregel in.' using errcode = '23514';
  end if;
  if (select sum((entry->>'quantity')::int) from jsonb_array_elements(p_items) entry)
    is distinct from changed.quantity then raise exception 'Het aantal komt niet overeen met de productregels.'; end if;
  select jsonb_agg(value order by value::text) into previous_items from (
    select jsonb_build_object('product', product, 'quantity', quantity,
      'product_code', product_code, 'size', size, 'personalisation', personalisation) as value
    from public.order_items where order_id = p_order_id
  ) existing;
  select jsonb_agg(value order by value::text) into incoming_items from (
    select jsonb_build_object('product', entry->>'product', 'quantity', (entry->>'quantity')::integer,
      'product_code', nullif(entry->>'product_code', ''), 'size', nullif(entry->>'size', ''),
      'personalisation', nullif(entry->'personalisation', 'null'::jsonb)) as value
    from jsonb_array_elements(p_items) entry
  ) incoming;
  -- Whitelist editable metadata; client input cannot alter IDs or order numbers.
  update public.orders set store_id = changed.store_id, club_name = changed.club_name,
    accepted_by = changed.accepted_by, wefact_reference = changed.wefact_reference,
    wefact_quote_reference = changed.wefact_quote_reference, wefact_quote_url = changed.wefact_quote_url,
    wefact_invoice_reference = changed.wefact_invoice_reference, wefact_invoice_url = changed.wefact_invoice_url,
    logo_action = changed.logo_action, article_order_responsibility = changed.article_order_responsibility,
    supplier = changed.supplier, article_out_of_stock = changed.article_out_of_stock,
    expected_article_delivery_date = changed.expected_article_delivery_date,
    article_delivery_reminder_days_before = changed.article_delivery_reminder_days_before,
    article_delivery_reminder_sent_at = changed.article_delivery_reminder_sent_at,
    print_supplier = changed.print_supplier, customer_email = changed.customer_email,
    product_description = changed.product_description, print_instructions = changed.print_instructions,
    partial_ready = changed.partial_ready, quantity = changed.quantity, has_print = changed.has_print, print_status = changed.print_status,
    status = changed.status, deadline = changed.deadline, delivery_date = changed.delivery_date,
    notes = changed.notes where id = p_order_id;
  -- Saving unrelated customer details must not invalidate an unchanged proof.
  if previous_items = incoming_items then
    -- Availability updates preserve item IDs and approved print details.
    for item in select jsonb_array_elements(p_items) loop
      select id into matched_id from public.order_items
      where order_id = p_order_id and not (id = any(used_ids))
        and product = item->>'product' and quantity = (item->>'quantity')::integer
        and product_code is not distinct from nullif(item->>'product_code', '')
        and size is not distinct from nullif(item->>'size', '')
        and personalisation is not distinct from nullif(item->'personalisation', 'null'::jsonb)
      order by (id = (item->>'id')::uuid) desc nulls last, (supplier_available_date is not distinct from nullif(item->>'supplier_available_date', '')::date) desc, id
      limit 1;
      if matched_id is null then raise exception 'Artikel kon niet worden gekoppeld.'; end if;
      used_ids := array_append(used_ids, matched_id);
      update public.order_items
      set supplier_available_date = nullif(item->>'supplier_available_date', '')::date,
          backorder_quantity = coalesce((item->>'backorder_quantity')::integer,0),
          backorder_date = nullif(item->>'backorder_date','')::date,
          backorder_note = nullif(btrim(item->>'backorder_note'),'')
      where id = matched_id and
        row(supplier_available_date,backorder_quantity,backorder_date,backorder_note) is distinct from
        row(nullif(item->>'supplier_available_date','')::date,coalesce((item->>'backorder_quantity')::integer,0),
            nullif(item->>'backorder_date','')::date,nullif(btrim(item->>'backorder_note'),''));
    end loop;
    return;
  end if;
  delete from public.order_items where order_id = p_order_id;
  for item in select jsonb_array_elements(p_items) loop
    insert into public.order_items (order_id, product, quantity, product_code, size, personalisation, supplier_available_date, backorder_quantity, backorder_date, backorder_note)
    values (p_order_id, item->>'product', (item->>'quantity')::integer,
      nullif(item->>'product_code', ''), nullif(item->>'size', ''), nullif(item->'personalisation', 'null'::jsonb), nullif(item->>'supplier_available_date', '')::date,
      coalesce((item->>'backorder_quantity')::integer,0),nullif(item->>'backorder_date','')::date,nullif(btrim(item->>'backorder_note'),''));
  end loop;
end;
$$;
revoke all on function public.replace_order_items(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.replace_order_items(uuid,jsonb,jsonb) to authenticated;

-- Insert the order and all its lines in a single transaction using the existing policies.
create function public.create_order_with_items(p_order jsonb,p_items jsonb)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare draft public.orders; new_id uuid;
begin
  draft := jsonb_populate_record(null::public.orders, p_order);
  if auth.uid() is null or not app_private.can_manage_order(draft.store_id) then
    raise exception 'Geen toegang tot deze winkel.' using errcode='42501';
  end if;
  insert into public.orders (
    store_id,
    club_name,
    accepted_by,
    wefact_reference,
    wefact_quote_reference,
    wefact_quote_url,
    wefact_invoice_reference,
    wefact_invoice_url,
    logo_action,
    article_order_responsibility,
    supplier,
    article_out_of_stock,
    expected_article_delivery_date,
    article_delivery_reminder_days_before,
    print_supplier,
    customer_email,
    product_description,
    print_instructions,
    quantity,
    partial_ready,
    has_print,
    article_status,
    print_status,
    status,
    deadline,
    delivery_date,
    notes
  ) values (
    draft.store_id,
    draft.club_name,
    draft.accepted_by,
    draft.wefact_reference,
    draft.wefact_quote_reference,
    draft.wefact_quote_url,
    draft.wefact_invoice_reference,
    draft.wefact_invoice_url,
    draft.logo_action,
    draft.article_order_responsibility,
    draft.supplier,
    draft.article_out_of_stock,
    draft.expected_article_delivery_date,
    draft.article_delivery_reminder_days_before,
    draft.print_supplier,
    draft.customer_email,
    draft.product_description,
    draft.print_instructions,
    draft.quantity,
    draft.partial_ready,
    draft.has_print,
    draft.article_status,
    draft.print_status,
    draft.status,
    draft.deadline,
    draft.delivery_date,
    draft.notes
  ) returning id into new_id;
  perform public.replace_order_items(new_id,p_items,'{}'::jsonb);
  return new_id;
end $$;
revoke all on function public.create_order_with_items(jsonb,jsonb) from public, anon;
grant execute on function public.create_order_with_items(jsonb,jsonb) to authenticated;
commit;
