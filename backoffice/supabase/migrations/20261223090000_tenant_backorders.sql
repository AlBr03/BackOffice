begin;
set local lock_timeout = '5s';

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
      select from public.order_items where partner_id=new.partner_id and order_id=new.id and backorder_quantity>0
    ) then raise exception 'Verwerk eerst alle openstaande naleveringen.' using errcode='23514'; end if;
  elsif new.backorder_quantity > 0 then
    select * into parent from public.orders where partner_id=new.partner_id and id=new.order_id for update;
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
  if app_private.tenant() is null or auth.uid() is null or not exists (
    select 1 from public.orders o where o.partner_id=app_private.tenant() and o.id = p_order_id
      and app_private.can_manage_order(o.store_id)
  ) then raise exception 'Geen toegang tot deze order.' using errcode = '42501'; end if;
  select * into changed from public.orders where partner_id=app_private.tenant() and id = p_order_id for update;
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

create or replace function public.submit_order(p_order jsonb,p_items jsonb,p_submission uuid) returns uuid
 language plpgsql security definer set search_path='' as $$
declare tenant uuid:=app_private.tenant(); actor uuid:=auth.uid(); o public.orders; result uuid;
begin
 if tenant is null or p_submission is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<1
 then raise exception 'Invalid submission'; end if;
 o:=jsonb_populate_record(null::public.orders,p_order);
 if not exists(select from public.stores where id=o.store_id and partner_id=tenant)
    or not coalesce(app_private.can_manage_order(o.store_id),false) then raise insufficient_privilege; end if;
 if (select sum(i.quantity) from jsonb_populate_recordset(null::public.order_items,p_items) i) is distinct from o.quantity
 then raise exception 'Ongeldig totaal.'; end if;
 insert into public.orders(partial_ready,partner_id,created_by,submission_id,store_id,club_name,accepted_by,wefact_reference,
 wefact_quote_reference,wefact_quote_url,wefact_invoice_reference,wefact_invoice_url,logo_action,
 article_order_responsibility,supplier,article_out_of_stock,expected_article_delivery_date,article_delivery_reminder_days_before,
 print_supplier,customer_email,product_description,print_instructions,quantity,has_print,article_status,print_status,status,deadline,delivery_date,notes)
 values(coalesce(o.partial_ready,false),tenant,actor,p_submission,o.store_id,o.club_name,o.accepted_by,o.wefact_reference,
 o.wefact_quote_reference,o.wefact_quote_url,o.wefact_invoice_reference,o.wefact_invoice_url,o.logo_action,
 coalesce(o.article_order_responsibility,'order_manager'),o.supplier,coalesce(o.article_out_of_stock,false),o.expected_article_delivery_date,coalesce(o.article_delivery_reminder_days_before,2),
 o.print_supplier,o.customer_email,o.product_description,o.print_instructions,o.quantity,coalesce(o.has_print,false),'new',o.print_status,'new',o.deadline,o.delivery_date,o.notes)
 on conflict(partner_id,created_by,submission_id) do nothing returning id into result;
 if result is null then
  select id into result from public.orders where partner_id=tenant and created_by=actor and submission_id=p_submission;
  return result;
 end if;
 insert into public.order_items(partner_id,order_id,product,quantity,product_code,size,supplier_available_date,personalisation,backorder_quantity,backorder_date,backorder_note)
 select tenant,result,i.product,i.quantity,i.product_code,i.size,i.supplier_available_date,i.personalisation,coalesce(i.backorder_quantity,0),i.backorder_date,i.backorder_note
 from jsonb_populate_recordset(null::public.order_items,p_items) i;
 insert into public.order_activity_log(partner_id,order_id,action_type,description,new_status,performed_by)
 values(tenant,result,'created',case when o.has_print then 'Order aangemaakt met printwerk' else 'Order aangemaakt' end,'new',actor);
 insert into public.email_outbox(partner_id,order_id,event_type,event_key) values(tenant,result,'expand_created','created:'||result);
 return result;
end $$;
-- Limit the print role to backorder fields on an existing, accessible print line.
create or replace function public.manage_print_backorder(
  p_order uuid, p_item uuid, p_quantity integer, p_date date, p_note text, p_previous jsonb
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if app_private.tenant() is null or auth.uid() is null or app_private.current_user_role() is distinct from 'print' then
    raise exception 'Geen toegang.' using errcode='42501';
  end if;
  perform 1 from public.orders o
    where o.partner_id=app_private.tenant() and o.id=p_order and o.has_print and app_private.can_select_order(o.store_id,o.has_print)
      and o.status <> 'completed' and o.article_status is distinct from 'completed'
    for update;
  if not found then
    raise exception 'Geen toegang tot een open printorder.' using errcode='42501';
  end if;
  update public.order_items
    set backorder_quantity=p_quantity,
        backorder_date=case when p_quantity>0 then p_date end,
        backorder_note=case when p_quantity>0 then nullif(btrim(p_note),'') end
    where partner_id=app_private.tenant() and id=p_item and order_id=p_order
      and jsonb_build_array(backorder_quantity,backorder_date,backorder_note)=p_previous
      and p_quantity between 0 and quantity and coalesce(length(p_note),0)<=250;
  if not found then
    raise exception 'Controleer het aantal en vernieuw de order. De nalevering kan inmiddels gewijzigd zijn.';
  end if;
  -- A closed or fully outstanding order has no partially ready portion.
  update public.orders o set partial_ready=false
    where o.partner_id=app_private.tenant() and o.id=p_order and o.partial_ready and not exists (
      select from public.order_items i where i.partner_id=o.partner_id and i.order_id=o.id
      having sum(i.backorder_quantity)>0 and sum(i.backorder_quantity)<sum(i.quantity)
    );
end $$;
revoke all on function public.manage_print_backorder(uuid,uuid,integer,date,text,jsonb) from public, anon;
grant execute on function public.manage_print_backorder(uuid,uuid,integer,date,text,jsonb) to authenticated;
commit;
