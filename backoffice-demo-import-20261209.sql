--
-- PostgreSQL database dump
--

\restrict UX5I01jqVN6Jmb5fRZQD5ouCNlqLMcY1vKmeVvFHiJdCGd6FdF8K84lhBwUpk59

-- Dumped from database version 17.6
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: app_private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA app_private;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: assign_order_number(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.assign_order_number() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
begin
  -- Includes inserts from older browser tabs still supplying timestamp numbers.
  new.order_number := pg_catalog.nextval('app_private.order_number_sequence'::regclass)::text;
  return new;
exception when sequence_generator_limit_exceeded then
  raise exception 'Alle zescijferige ordernummers zijn gebruikt. Neem contact op met hoofdkantoor.'
    using errcode = '54000';
end;
$$;


--
-- Name: audit_settings_change(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.audit_settings_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
begin
  insert into public.settings_history (setting_type, version, actor, previous_snapshot, snapshot)
  values (case when tg_table_name = 'business_settings' then 'business' else 'dropdowns' end,
    new.version, auth.uid(), to_jsonb(old), to_jsonb(new));
  return new;
end;
$$;


--
-- Name: can_manage_order(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.can_manage_order(order_store_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'app_private', 'public'
    AS $$
  select
    app_private.is_office_like_user()
    or (app_private.is_store_like_user() and app_private.current_user_store_id() = order_store_id)
$$;


--
-- Name: can_select_order(uuid, boolean); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.can_select_order(order_store_id uuid, order_has_print boolean) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'app_private', 'public'
    AS $$
  select
    app_private.is_office_like_user()
    or (app_private.current_user_role() = 'print' and coalesce(order_has_print, false))
    or (app_private.is_store_like_user() and app_private.current_user_store_id() = order_store_id)
$$;


--
-- Name: conversation_actor_allowed(uuid, uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.conversation_actor_allowed(p_order uuid, p_actor uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  select exists(select 1 from public.orders o join public.profiles p on p.id = p_actor
    where o.id = p_order and (p.role in ('admin','office','order_manager')
      or (p.role = 'print' and o.has_print)
      or (p.role in ('store','store_manager') and p.store_id = o.store_id)))
$$;


--
-- Name: current_user_role(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.current_user_role() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select role from public.profiles where id = auth.uid() limit 1
$$;


--
-- Name: current_user_store_id(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.current_user_store_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select store_id from public.profiles where id = auth.uid() limit 1
$$;


--
-- Name: enforce_order_required_fields(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.enforce_order_required_fields() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare
  rules jsonb;
  fields jsonb := '[]'::jsonb;
  field_name text;
  order_data jsonb;
begin
  select settings->'required' into rules from public.business_settings where id = 1;
  if tg_op = 'INSERT' then
    fields := coalesce(rules->'create', '[]'::jsonb);
  else
    if new.article_status is distinct from old.article_status then
      fields := fields || coalesce(rules->'transitions'->('article:' || new.article_status), '[]'::jsonb);
    end if;
    if new.print_status is distinct from old.print_status then
      fields := fields || coalesce(rules->'transitions'->('print:' || new.print_status), '[]'::jsonb);
    end if;
  end if;
  order_data := to_jsonb(new);
  for field_name in select jsonb_array_elements_text(fields) loop
    if field_name not in ('customer_email','accepted_by','supplier','print_supplier','logo_action','print_instructions','deadline','delivery_date','expected_article_delivery_date') then
      raise exception 'Onbekend verplicht orderveld: %', field_name;
    end if;
    if field_name in ('print_supplier','logo_action','print_instructions') and not coalesce(new.has_print,false) then continue; end if;
    if field_name = 'expected_article_delivery_date' and not coalesce(new.article_out_of_stock,false) then continue; end if;
    if nullif(btrim(order_data->>field_name), '') is null then
      raise exception 'Verplicht orderveld ontbreekt: %', field_name using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;


--
-- Name: invalidate_personalisation_approval(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.invalidate_personalisation_approval() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare target_id uuid;
begin
  if tg_op = 'UPDATE' then
    if row(old.order_id, old.product, old.quantity, old.product_code, old.size, old.personalisation)
      is not distinct from row(new.order_id, new.product, new.quantity, new.product_code, new.size, new.personalisation) then
      return null;
    end if;
  end if;
  if tg_op = 'DELETE' then target_id := old.order_id; else target_id := new.order_id; end if;
  update public.orders set personalisation_version = personalisation_version + 1,
    print_proof_status = case when has_print and print_proof_status in ('approved','rejected') then 'pending' else print_proof_status end,
    print_proof_feedback = case when has_print then null else print_proof_feedback end,
    print_proof_responded_at = case when has_print then null else print_proof_responded_at end
    where id = target_id;
  return null;
end;
$$;


--
-- Name: invalidate_print_instructions_approval(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.invalidate_print_instructions_approval() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
begin
  if new.print_instructions is distinct from old.print_instructions then
    new.personalisation_version := old.personalisation_version + 1;
    if new.has_print and new.print_proof_status in ('approved','rejected') then
      new.print_proof_status := 'pending';
      new.print_proof_feedback := null;
      new.print_proof_responded_at := null;
    end if;
  end if;
  return new;
end;
$$;


--
-- Name: is_office_like_user(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.is_office_like_user() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'app_private', 'public'
    AS $$
  select coalesce(app_private.current_user_role() in ('office', 'order_manager', 'admin'), false)
$$;


--
-- Name: is_store_like_user(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.is_store_like_user() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'app_private', 'public'
    AS $$
  select coalesce(app_private.current_user_role() in ('store', 'store_manager'), false)
$$;


--
-- Name: storage_order_id(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.storage_order_id(file_path text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
declare
  first_segment text;
begin
  first_segment := (storage.foldername(file_path))[1];
  return first_segment::uuid;
exception
  when others then
    return null;
end;
$$;


--
-- Name: validate_item_personalisation(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.validate_item_personalisation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
declare
  p jsonb := new.personalisation;
  r jsonb;
  c jsonb;
  v jsonb;
  ids text[] := '{}';
  total bigint := 0;
  key_name text;
begin
  if p is null then return new; end if;
  if jsonb_typeof(p) <> 'object'
    or jsonb_typeof(p->'instructions') is distinct from 'string'
    or length(p->>'instructions') > 4000
    or jsonb_typeof(p->'columns') is distinct from 'array'
    or jsonb_typeof(p->'rows') is distinct from 'array' then
    raise exception 'Ongeldige personalisatietabel.' using errcode = '23514';
  end if;
  if jsonb_array_length(p->'columns') > 12 or jsonb_array_length(p->'rows') > 1000 then
    raise exception 'Maximaal 12 extra kolommen en 1000 personalisatieregels.' using errcode = '23514';
  end if;
  for c in select jsonb_array_elements(p->'columns') loop
    if jsonb_typeof(c->'id') is distinct from 'string'
      or (c->>'id') !~ '^field_[a-zA-Z0-9_-]+$' or (c->>'id') = any(ids)
      or jsonb_typeof(c->'label') is distinct from 'string'
      or length(btrim(c->>'label')) = 0 or length(c->>'label') > 80 then
      raise exception 'Ongeldige extra kolom.' using errcode = '23514';
    end if;
    ids := array_append(ids, c->>'id');
  end loop;
  for r in select jsonb_array_elements(p->'rows') loop
    if jsonb_typeof(r->'quantity') is distinct from 'number'
      or (r->>'quantity') !~ '^[0-9]{1,6}$'
      or jsonb_typeof(r->'extra') is distinct from 'object' then
      raise exception 'Ongeldig aantal of extra velden.' using errcode = '23514';
    end if;
    if (r->>'quantity')::integer < 1 or (r->>'quantity')::integer > 100000 then
      raise exception 'Elk aantal moet tussen 1 en 100000 liggen.' using errcode = '23514';
    end if;
    total := total + (r->>'quantity')::integer;
    foreach key_name in array array['initials','number','name','notes'] loop
      if jsonb_typeof(r->key_name) is distinct from 'string' or length(r->>key_name) > 1000 then
        raise exception 'Ongeldige celwaarde (maximaal 1000 tekens).' using errcode = '23514';
      end if;
    end loop;
    for key_name, v in select * from jsonb_each(r->'extra') loop
      if not (key_name = any(ids)) or jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 1000 then
        raise exception 'Ongeldige extra celwaarde.' using errcode = '23514';
      end if;
    end loop;
  end loop;
  if jsonb_array_length(p->'rows') > 0 and total <> new.quantity then
    raise exception 'Personalisatieaantallen moeten overeenkomen met het artikelaantal (%).', new.quantity using errcode = '23514';
  end if;
  return new;
end;
$_$;


--
-- Name: conversation_action(uuid, text, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.conversation_action(p_order uuid, p_token text, p_actor uuid, p_action text, p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare
  thread public.order_conversations;
  existing public.order_messages;
  next_id bigint;
  seen_id bigint;
  nonce uuid;
  message_body text;
  target uuid;
  next_team text;
  next_status text;
begin
  -- Lock the parent to serialize first messages, retries, read markers and assignment.
  perform 1 from public.orders where id = p_order for update;
  if not found then raise exception 'Order niet gevonden.' using errcode = '42501'; end if;
  if p_actor is null then
    if p_token is null or not exists(select 1 from public.orders where id = p_order and tracking_token = p_token) then
      raise exception 'Geen toegang.' using errcode = '42501';
    end if;
  elsif not app_private.conversation_actor_allowed(p_order,p_actor) then
    raise exception 'Geen toegang.' using errcode = '42501';
  end if;
  if p_action not in ('send','read','manage') or p_action is null then
    raise exception 'Ongeldige actie.' using errcode = '23514';
  end if;
  if p_action = 'manage' and p_actor is null then raise exception 'Geen toegang.' using errcode = '42501'; end if;
  insert into public.order_conversations(order_id) values(p_order) on conflict do nothing;
  select * into thread from public.order_conversations where order_id = p_order for update;
  if p_action = 'send' then
    message_body := btrim(p_payload->>'body');
    if message_body is null or length(message_body) not between 1 and 4000 then
      raise exception 'Vul een bericht in van maximaal 4000 tekens.' using errcode = '23514';
    end if;
    nonce := (p_payload->>'nonce')::uuid;
    if nonce is null then raise exception 'Ongeldig berichtnummer.' using errcode = '23514'; end if;
    select * into existing from public.order_messages where order_id = p_order and client_nonce = nonce;
    if found then
      if existing.sender_id is distinct from p_actor or existing.body <> message_body then
        raise exception 'Ongeldig herhaald bericht.' using errcode = '23514';
      end if;
      return jsonb_build_object('id',existing.id,'duplicate',true);
    end if;
    if p_actor is null and (
      exists(select 1 from public.order_messages where order_id = p_order and sender_kind = 'customer' and created_at > now() - interval '15 seconds')
      or (select count(*) from public.order_messages where order_id = p_order and sender_kind = 'customer' and created_at > now() - interval '1 hour') >= 20
    ) then raise exception 'Wacht even voordat u nog een bericht verstuurt (maximaal 20 per uur).' using errcode = 'P0001'; end if;
    insert into public.order_messages(order_id,sender_kind,sender_id,body,client_nonce)
      values(p_order,case when p_actor is null then 'customer' else 'staff' end,p_actor,message_body,nonce)
      returning id into next_id;
    update public.order_conversations set last_message_id = next_id,
      last_staff_message_id = case when p_actor is null then last_staff_message_id else next_id end,
      status = case when p_actor is null then 'open' else 'answered' end,
      revision = revision + 1, updated_at = now() where order_id = p_order;
    if p_actor is not null then
      insert into public.order_conversation_reads(order_id,user_id,last_seen_id) values(p_order,p_actor,next_id)
        on conflict(order_id,user_id) do update set last_seen_id = greatest(order_conversation_reads.last_seen_id,excluded.last_seen_id);
    end if;
    insert into public.order_activity_log(order_id,action_type,description,performed_by)
      values(p_order,'conversation_message',case when p_actor is null then 'Nieuw klantbericht' else 'Antwoord aan klant verstuurd' end,p_actor);
    return jsonb_build_object('id',next_id,'duplicate',false);
  elsif p_action = 'read' then
    seen_id := (p_payload->>'through')::bigint;
    if seen_id is null or seen_id < 0 or (seen_id <> 0 and not exists(select 1 from public.order_messages where order_id = p_order and id = seen_id)) then
      raise exception 'Ongeldig gelezen bericht.' using errcode = '23514';
    end if;
    if p_actor is null then
      update public.order_conversations set customer_read_id = greatest(customer_read_id,seen_id) where order_id = p_order;
    else
      insert into public.order_conversation_reads(order_id,user_id,last_seen_id) values(p_order,p_actor,seen_id)
        on conflict(order_id,user_id) do update set last_seen_id = greatest(order_conversation_reads.last_seen_id,excluded.last_seen_id);
    end if;
    return '{}'::jsonb;
  else
    if (p_payload->>'revision')::integer is distinct from thread.revision then
      raise exception 'Het gesprek is gewijzigd. Vernieuw het gesprek en probeer opnieuw.' using errcode = '40001';
    end if;
    next_team := p_payload->>'team'; next_status := p_payload->>'status';
    target := nullif(p_payload->>'assigned_user','')::uuid;
    if next_team is null or next_team not in ('store','office','print') or next_status is null or next_status not in ('open','answered','closed') then
      raise exception 'Ongeldige toewijzing of status.' using errcode = '23514';
    end if;
    if next_team = 'print' and not exists(select 1 from public.orders where id = p_order and has_print) then
      raise exception 'Deze order heeft geen printwerk.' using errcode = '23514';
    end if;
    if target is not null and not app_private.conversation_actor_allowed(p_order,target) then
      raise exception 'Deze medewerker heeft geen toegang tot de order.' using errcode = '23514';
    end if;
    update public.order_conversations set team = next_team, status = next_status, assigned_user = target,
      revision = revision + 1, updated_at = now() where order_id = p_order;
    insert into public.order_activity_log(order_id,action_type,description,performed_by)
      values(p_order,'conversation_message','Klantgesprek toegewezen of status aangepast',p_actor);
    return jsonb_build_object('notify', next_status <> 'closed' and thread.last_message_id > thread.last_staff_message_id
      and (target is distinct from thread.assigned_user or next_team is distinct from thread.team));
  end if;
end;
$$;


--
-- Name: public_business_details(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.public_business_details() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  select jsonb_build_object(
    'company', coalesce(settings->'company', '{}'::jsonb),
    'stores', coalesce((select jsonb_object_agg(entry.key, (entry.value - 'defaults') || '{"defaults":null}'::jsonb)
      from jsonb_each(coalesce(settings->'stores', '{}'::jsonb)) entry), '{}'::jsonb)
  ) from public.business_settings where id = 1
$$;


--
-- Name: replace_order_items(uuid, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.replace_order_items(p_order_id uuid, p_items jsonb, p_changes jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare item jsonb; changed public.orders; previous_items jsonb; incoming_items jsonb; matched_id uuid; used_ids uuid[] := '{}';
begin
  if auth.uid() is null or not exists (
    select 1 from public.orders o where o.id = p_order_id
      and app_private.can_manage_order(o.store_id)
  ) then raise exception 'Geen toegang tot deze order.' using errcode = '42501'; end if;
  select * into changed from public.orders where id = p_order_id for update;
  changed := jsonb_populate_record(changed, p_changes);
  if not app_private.can_manage_order(changed.store_id) then
    raise exception 'Geen toegang tot de gekozen winkel.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Vul minimaal een productregel in.' using errcode = '23514';
  end if;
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
    quantity = changed.quantity, has_print = changed.has_print, print_status = changed.print_status,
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
      order by (supplier_available_date is not distinct from nullif(item->>'supplier_available_date', '')::date) desc, id
      limit 1;
      if matched_id is null then raise exception 'Artikel kon niet worden gekoppeld.'; end if;
      used_ids := array_append(used_ids, matched_id);
      update public.order_items
      set supplier_available_date = nullif(item->>'supplier_available_date', '')::date
      where id = matched_id and supplier_available_date is distinct from nullif(item->>'supplier_available_date', '')::date;
    end loop;
    return;
  end if;
  delete from public.order_items where order_id = p_order_id;
  for item in select jsonb_array_elements(p_items) loop
    insert into public.order_items (order_id, product, quantity, product_code, size, personalisation, supplier_available_date)
    values (p_order_id, item->>'product', (item->>'quantity')::integer,
      nullif(item->>'product_code', ''), nullif(item->>'size', ''), nullif(item->'personalisation', 'null'::jsonb), nullif(item->>'supplier_available_date', '')::date);
  end loop;
end;
$$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


--
-- Name: order_number_sequence; Type: SEQUENCE; Schema: app_private; Owner: -
--

CREATE SEQUENCE app_private.order_number_sequence
    AS integer
    START WITH 100000
    INCREMENT BY 1
    MINVALUE 100000
    MAXVALUE 999999
    CACHE 1;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: business_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_settings (
    id integer NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT business_settings_id_check CHECK ((id = 1)),
    CONSTRAINT business_settings_settings_check CHECK ((jsonb_typeof(settings) = 'object'::text))
);


--
-- Name: dropdown_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dropdown_settings (
    id integer NOT NULL,
    options jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT dropdown_settings_id_check CHECK ((id = 1)),
    CONSTRAINT dropdown_settings_options_check CHECK ((jsonb_typeof(options) = 'object'::text))
);


--
-- Name: notification_read_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_read_state (
    user_id uuid NOT NULL,
    last_seen_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


--
-- Name: order_activity_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_activity_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    action_type text NOT NULL,
    description text NOT NULL,
    old_status text,
    new_status text,
    performed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.order_activity_log REPLICA IDENTITY FULL;


--
-- Name: order_conversation_reads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_conversation_reads (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    last_seen_id bigint DEFAULT 0 NOT NULL
);


--
-- Name: order_conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_conversations (
    order_id uuid NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    team text DEFAULT 'store'::text NOT NULL,
    assigned_user uuid,
    revision integer DEFAULT 0 NOT NULL,
    last_message_id bigint DEFAULT 0 NOT NULL,
    last_staff_message_id bigint DEFAULT 0 NOT NULL,
    customer_read_id bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_conversations_status_check CHECK ((status = ANY (ARRAY['open'::text, 'answered'::text, 'closed'::text]))),
    CONSTRAINT order_conversations_team_check CHECK ((team = ANY (ARRAY['store'::text, 'office'::text, 'print'::text])))
);


--
-- Name: order_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    file_path text NOT NULL,
    file_name text NOT NULL,
    mime_type text,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.order_files REPLICA IDENTITY FULL;


--
-- Name: order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    product text NOT NULL,
    quantity integer NOT NULL,
    product_code text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    size text,
    personalisation jsonb,
    supplier_available_date date,
    CONSTRAINT order_items_quantity_check CHECK ((quantity > 0))
);


--
-- Name: COLUMN order_items.supplier_available_date; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.order_items.supplier_available_date IS 'Expected availability at the supplier, not arrival at the store.';


--
-- Name: order_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_messages (
    id bigint NOT NULL,
    order_id uuid NOT NULL,
    sender_kind text NOT NULL,
    sender_id uuid,
    body text NOT NULL,
    client_nonce uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_messages_body_check CHECK (((length(btrim(body)) >= 1) AND (length(btrim(body)) <= 4000))),
    CONSTRAINT order_messages_sender_kind_check CHECK ((sender_kind = ANY (ARRAY['customer'::text, 'staff'::text])))
);


--
-- Name: order_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.order_messages ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.order_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_number text NOT NULL,
    store_id uuid NOT NULL,
    club_name text NOT NULL,
    product_description text NOT NULL,
    quantity integer NOT NULL,
    has_print boolean DEFAULT false NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    deadline date,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_by text,
    wefact_reference text,
    logo_action text,
    supplier text,
    print_instructions text,
    delivery_date date,
    customer_email text,
    tracking_token text DEFAULT (gen_random_uuid())::text,
    article_status text DEFAULT 'new'::text,
    print_status text,
    wefact_quote_reference text,
    wefact_quote_url text,
    wefact_invoice_reference text,
    wefact_invoice_url text,
    print_proof_status text DEFAULT 'pending'::text,
    print_proof_feedback text,
    print_proof_responded_at timestamp with time zone,
    article_order_responsibility text DEFAULT 'order_manager'::text NOT NULL,
    print_supplier text,
    article_ordered_at timestamp with time zone,
    logos_ordered_at timestamp with time zone,
    article_order_reminder_sent_at timestamp with time zone,
    logo_order_reminder_sent_at timestamp with time zone,
    article_arrival_reminder_sent_at timestamp with time zone,
    article_out_of_stock boolean DEFAULT false NOT NULL,
    expected_article_delivery_date date,
    article_delivery_reminder_days_before integer DEFAULT 2 NOT NULL,
    article_delivery_reminder_sent_at timestamp with time zone,
    personalisation_version integer DEFAULT 0 NOT NULL,
    CONSTRAINT orders_article_order_responsibility_check CHECK ((article_order_responsibility = ANY (ARRAY['order_manager'::text, 'store_manager'::text, 'not_needed'::text, 'ordered_by_seller'::text]))),
    CONSTRAINT orders_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['new'::text, 'in_progress'::text, 'waiting_print'::text, 'completed'::text])))
);

ALTER TABLE ONLY public.orders REPLICA IDENTITY FULL;


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text,
    role text NOT NULL,
    store_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['pending'::text, 'store'::text, 'store_manager'::text, 'office'::text, 'order_manager'::text, 'print'::text, 'admin'::text])))
);


--
-- Name: settings_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.settings_history (
    id bigint NOT NULL,
    setting_type text NOT NULL,
    version integer NOT NULL,
    actor uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    previous_snapshot jsonb NOT NULL,
    snapshot jsonb NOT NULL,
    CONSTRAINT settings_history_setting_type_check CHECK ((setting_type = ANY (ARRAY['business'::text, 'dropdowns'::text])))
);


--
-- Name: settings_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.settings_history ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.settings_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: stores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_preferences (
    user_id uuid NOT NULL,
    preferences jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_preferences_preferences_check CHECK ((jsonb_typeof(preferences) = 'object'::text))
);


--
-- Name: business_settings business_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_settings
    ADD CONSTRAINT business_settings_pkey PRIMARY KEY (id);


--
-- Name: dropdown_settings dropdown_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dropdown_settings
    ADD CONSTRAINT dropdown_settings_pkey PRIMARY KEY (id);


--
-- Name: notification_read_state notification_read_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_read_state
    ADD CONSTRAINT notification_read_state_pkey PRIMARY KEY (user_id);


--
-- Name: order_activity_log order_activity_log_action_type_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.order_activity_log
    ADD CONSTRAINT order_activity_log_action_type_check CHECK ((action_type = ANY (ARRAY['created'::text, 'order_updated'::text, 'status_changed'::text, 'reminder_sent'::text, 'customer_logo_uploaded'::text, 'print_proof_ready'::text, 'print_proof_approved'::text, 'print_proof_rejected'::text, 'conversation_message'::text]))) NOT VALID;


--
-- Name: order_activity_log order_activity_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_activity_log
    ADD CONSTRAINT order_activity_log_pkey PRIMARY KEY (id);


--
-- Name: order_conversation_reads order_conversation_reads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_conversation_reads
    ADD CONSTRAINT order_conversation_reads_pkey PRIMARY KEY (order_id, user_id);


--
-- Name: order_conversations order_conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_conversations
    ADD CONSTRAINT order_conversations_pkey PRIMARY KEY (order_id);


--
-- Name: order_files order_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_files
    ADD CONSTRAINT order_files_pkey PRIMARY KEY (id);


--
-- Name: order_items order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);


--
-- Name: order_messages order_messages_order_id_client_nonce_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_order_id_client_nonce_key UNIQUE (order_id, client_nonce);


--
-- Name: order_messages order_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_pkey PRIMARY KEY (id);


--
-- Name: orders orders_order_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: settings_history settings_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings_history
    ADD CONSTRAINT settings_history_pkey PRIMARY KEY (id);


--
-- Name: stores stores_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stores
    ADD CONSTRAINT stores_name_key UNIQUE (name);


--
-- Name: stores stores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stores
    ADD CONSTRAINT stores_pkey PRIMARY KEY (id);


--
-- Name: user_preferences user_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: order_activity_log_order_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_activity_log_order_id_created_at_idx ON public.order_activity_log USING btree (order_id, created_at DESC);


--
-- Name: order_files_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_files_order_id_idx ON public.order_files USING btree (order_id);


--
-- Name: order_items_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_order_id_idx ON public.order_items USING btree (order_id);


--
-- Name: order_items_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_product_idx ON public.order_items USING btree (product);


--
-- Name: order_messages_customer_rate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_messages_customer_rate_idx ON public.order_messages USING btree (order_id, created_at DESC) WHERE (sender_kind = 'customer'::text);


--
-- Name: order_messages_order_cursor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_messages_order_cursor_idx ON public.order_messages USING btree (order_id, id DESC);


--
-- Name: orders_article_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_article_status_created_at_idx ON public.orders USING btree (article_status, created_at DESC);


--
-- Name: orders_article_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_article_status_idx ON public.orders USING btree (article_status);


--
-- Name: orders_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_created_at_idx ON public.orders USING btree (created_at DESC);


--
-- Name: orders_expected_article_delivery_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_expected_article_delivery_date_idx ON public.orders USING btree (expected_article_delivery_date) WHERE ((article_out_of_stock = true) AND (article_delivery_reminder_sent_at IS NULL));


--
-- Name: orders_has_print_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_has_print_created_at_idx ON public.orders USING btree (has_print, created_at DESC);


--
-- Name: orders_print_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_print_status_created_at_idx ON public.orders USING btree (print_status, created_at DESC);


--
-- Name: orders_print_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_print_status_idx ON public.orders USING btree (print_status);


--
-- Name: orders_six_digit_number_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX orders_six_digit_number_unique ON public.orders USING btree (order_number) WHERE (order_number ~ '^[0-9]{6}$'::text);


--
-- Name: orders_store_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_store_id_created_at_idx ON public.orders USING btree (store_id, created_at DESC);


--
-- Name: orders_store_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_store_id_idx ON public.orders USING btree (store_id);


--
-- Name: orders_tracking_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX orders_tracking_token_idx ON public.orders USING btree (tracking_token);


--
-- Name: settings_history_type_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX settings_history_type_time_idx ON public.settings_history USING btree (setting_type, changed_at DESC);


--
-- Name: business_settings business_settings_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER business_settings_audit AFTER UPDATE ON public.business_settings FOR EACH ROW EXECUTE FUNCTION app_private.audit_settings_change();


--
-- Name: dropdown_settings dropdown_settings_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER dropdown_settings_audit AFTER UPDATE ON public.dropdown_settings FOR EACH ROW EXECUTE FUNCTION app_private.audit_settings_change();


--
-- Name: order_items order_items_invalidate_approval; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_items_invalidate_approval AFTER INSERT OR DELETE OR UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION app_private.invalidate_personalisation_approval();


--
-- Name: order_items order_items_validate_personalisation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_items_validate_personalisation BEFORE INSERT OR UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION app_private.validate_item_personalisation();


--
-- Name: orders orders_assign_order_number; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER orders_assign_order_number BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION app_private.assign_order_number();


--
-- Name: orders orders_configured_required_fields; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER orders_configured_required_fields BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION app_private.enforce_order_required_fields();


--
-- Name: orders orders_print_instructions_approval; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER orders_print_instructions_approval BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION app_private.invalidate_print_instructions_approval();


--
-- Name: orders trg_orders_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: business_settings business_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_settings
    ADD CONSTRAINT business_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: dropdown_settings dropdown_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dropdown_settings
    ADD CONSTRAINT dropdown_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: notification_read_state notification_read_state_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_read_state
    ADD CONSTRAINT notification_read_state_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: order_activity_log order_activity_log_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_activity_log
    ADD CONSTRAINT order_activity_log_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_activity_log order_activity_log_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_activity_log
    ADD CONSTRAINT order_activity_log_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: order_conversation_reads order_conversation_reads_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_conversation_reads
    ADD CONSTRAINT order_conversation_reads_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.order_conversations(order_id) ON DELETE CASCADE;


--
-- Name: order_conversation_reads order_conversation_reads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_conversation_reads
    ADD CONSTRAINT order_conversation_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: order_conversations order_conversations_assigned_user_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_conversations
    ADD CONSTRAINT order_conversations_assigned_user_fkey FOREIGN KEY (assigned_user) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: order_conversations order_conversations_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_conversations
    ADD CONSTRAINT order_conversations_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_files order_files_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_files
    ADD CONSTRAINT order_files_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_files order_files_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_files
    ADD CONSTRAINT order_files_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: order_items order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_messages order_messages_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.order_conversations(order_id) ON DELETE CASCADE;


--
-- Name: order_messages order_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: orders orders_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: orders orders_store_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_store_id_fkey FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE RESTRICT;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_store_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_store_id_fkey FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE SET NULL;


--
-- Name: settings_history settings_history_actor_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings_history
    ADD CONSTRAINT settings_history_actor_fkey FOREIGN KEY (actor) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: user_preferences user_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: business_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: business_settings business_settings_manage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY business_settings_manage ON public.business_settings FOR UPDATE TO authenticated USING ((app_private.current_user_role() = ANY (ARRAY['admin'::text, 'office'::text]))) WITH CHECK ((app_private.current_user_role() = ANY (ARRAY['admin'::text, 'office'::text])));


--
-- Name: business_settings business_settings_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY business_settings_read ON public.business_settings FOR SELECT TO authenticated USING (true);


--
-- Name: dropdown_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dropdown_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: dropdown_settings dropdown_settings_manage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dropdown_settings_manage ON public.dropdown_settings FOR UPDATE TO authenticated USING ((app_private.current_user_role() = ANY (ARRAY['admin'::text, 'office'::text]))) WITH CHECK ((app_private.current_user_role() = ANY (ARRAY['admin'::text, 'office'::text])));


--
-- Name: dropdown_settings dropdown_settings_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dropdown_settings_read ON public.dropdown_settings FOR SELECT TO authenticated, anon USING (true);


--
-- Name: notification_read_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_read_state ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_read_state notification_read_state_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_read_state_insert_own ON public.notification_read_state FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: notification_read_state notification_read_state_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_read_state_select_own ON public.notification_read_state FOR SELECT TO authenticated USING ((user_id = auth.uid()));


--
-- Name: notification_read_state notification_read_state_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_read_state_update_own ON public.notification_read_state FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: orders office and admin can delete orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "office and admin can delete orders" ON public.orders FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = ANY (ARRAY['office'::text, 'admin'::text]))))));


--
-- Name: order_activity_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_activity_log ENABLE ROW LEVEL SECURITY;

--
-- Name: order_activity_log order_activity_office_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_activity_office_delete ON public.order_activity_log FOR DELETE TO authenticated USING (app_private.is_office_like_user());


--
-- Name: order_activity_log order_activity_office_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_activity_office_update ON public.order_activity_log FOR UPDATE TO authenticated USING (app_private.is_office_like_user()) WITH CHECK (app_private.is_office_like_user());


--
-- Name: order_activity_log order_activity_role_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_activity_role_insert ON public.order_activity_log FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_activity_log.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print)))));


--
-- Name: order_activity_log order_activity_role_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_activity_role_select ON public.order_activity_log FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_activity_log.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print)))));


--
-- Name: order_conversation_reads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_conversation_reads ENABLE ROW LEVEL SECURITY;

--
-- Name: order_conversations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_conversations ENABLE ROW LEVEL SECURITY;

--
-- Name: order_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_files ENABLE ROW LEVEL SECURITY;

--
-- Name: order_files order_files_office_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_files_office_delete ON public.order_files FOR DELETE TO authenticated USING (app_private.is_office_like_user());


--
-- Name: order_files order_files_role_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_files_role_insert ON public.order_files FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_files.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print)))));


--
-- Name: order_files order_files_role_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_files_role_select ON public.order_files FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_files.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print)))));


--
-- Name: order_files order_files_role_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_files_role_update ON public.order_files FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_files.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_files.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print)))));


--
-- Name: order_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

--
-- Name: order_items order_items_role_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_items_role_delete ON public.order_items FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_items.order_id) AND app_private.can_manage_order(orders.store_id)))));


--
-- Name: order_items order_items_role_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_items_role_insert ON public.order_items FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_items.order_id) AND app_private.can_manage_order(orders.store_id)))));


--
-- Name: order_items order_items_role_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_items_role_select ON public.order_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_items.order_id) AND app_private.can_select_order(orders.store_id, orders.has_print)))));


--
-- Name: order_items order_items_role_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_items_role_update ON public.order_items FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_items.order_id) AND app_private.can_manage_order(orders.store_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.orders
  WHERE ((orders.id = order_items.order_id) AND app_private.can_manage_order(orders.store_id)))));


--
-- Name: order_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

--
-- Name: orders orders_office_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY orders_office_delete ON public.orders FOR DELETE TO authenticated USING (app_private.is_office_like_user());


--
-- Name: orders orders_role_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY orders_role_insert ON public.orders FOR INSERT TO authenticated WITH CHECK (app_private.can_manage_order(store_id));


--
-- Name: orders orders_role_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY orders_role_select ON public.orders FOR SELECT TO authenticated USING (app_private.can_select_order(store_id, has_print));


--
-- Name: orders orders_role_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY orders_role_update ON public.orders FOR UPDATE TO authenticated USING (app_private.can_manage_order(store_id)) WITH CHECK (app_private.can_manage_order(store_id));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles readable by signed in users; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "profiles readable by signed in users" ON public.profiles FOR SELECT USING ((auth.uid() IS NOT NULL));


--
-- Name: profiles profiles_office_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_office_delete ON public.profiles FOR DELETE TO authenticated USING (app_private.is_office_like_user());


--
-- Name: profiles profiles_office_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_office_insert ON public.profiles FOR INSERT TO authenticated WITH CHECK (app_private.is_office_like_user());


--
-- Name: profiles profiles_office_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_office_update ON public.profiles FOR UPDATE TO authenticated USING (app_private.is_office_like_user()) WITH CHECK (app_private.is_office_like_user());


--
-- Name: profiles profiles_select_own_or_office; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_own_or_office ON public.profiles FOR SELECT TO authenticated USING (((id = auth.uid()) OR app_private.is_office_like_user()));


--
-- Name: settings_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.settings_history ENABLE ROW LEVEL SECURITY;

--
-- Name: settings_history settings_history_managers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY settings_history_managers ON public.settings_history FOR SELECT TO authenticated USING ((app_private.current_user_role() = ANY (ARRAY['admin'::text, 'office'::text])));


--
-- Name: orders store users and admins can create orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "store users and admins can create orders" ON public.orders FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND ((p.role = ANY (ARRAY['admin'::text, 'office'::text])) OR ((p.role = 'store'::text) AND (p.store_id = orders.store_id)))))));


--
-- Name: orders store users and admins can update allowed orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "store users and admins can update allowed orders" ON public.orders FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND ((p.role = ANY (ARRAY['admin'::text, 'office'::text, 'print'::text])) OR ((p.role = 'store'::text) AND (p.store_id = orders.store_id))))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND ((p.role = ANY (ARRAY['admin'::text, 'office'::text, 'print'::text])) OR ((p.role = 'store'::text) AND (p.store_id = orders.store_id)))))));


--
-- Name: stores; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;

--
-- Name: stores stores_authenticated_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stores_authenticated_select ON public.stores FOR SELECT TO authenticated USING (true);


--
-- Name: stores stores_office_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stores_office_delete ON public.stores FOR DELETE TO authenticated USING (app_private.is_office_like_user());


--
-- Name: stores stores_office_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stores_office_insert ON public.stores FOR INSERT TO authenticated WITH CHECK (app_private.is_office_like_user());


--
-- Name: stores stores_office_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stores_office_update ON public.stores FOR UPDATE TO authenticated USING (app_private.is_office_like_user()) WITH CHECK (app_private.is_office_like_user());


--
-- Name: user_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_preferences user_preferences_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_preferences_own ON public.user_preferences TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: order_activity_log users can add allowed activity logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can add allowed activity logs" ON public.order_activity_log FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.orders o
     JOIN public.profiles p ON ((p.id = auth.uid())))
  WHERE ((o.id = order_activity_log.order_id) AND ((p.role = ANY (ARRAY['office'::text, 'print'::text, 'admin'::text])) OR ((p.role = 'store'::text) AND (p.store_id = o.store_id)))))));


--
-- Name: order_files users can add allowed order files; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can add allowed order files" ON public.order_files FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.orders o
     JOIN public.profiles p ON ((p.id = auth.uid())))
  WHERE ((o.id = order_files.order_id) AND ((p.role = ANY (ARRAY['office'::text, 'print'::text, 'admin'::text])) OR ((p.role = 'store'::text) AND (p.store_id = o.store_id)))))));


--
-- Name: order_activity_log users can read allowed activity logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can read allowed activity logs" ON public.order_activity_log FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.orders o
     JOIN public.profiles p ON ((p.id = auth.uid())))
  WHERE ((o.id = order_activity_log.order_id) AND ((p.role = ANY (ARRAY['office'::text, 'print'::text, 'admin'::text])) OR ((p.role = 'store'::text) AND (p.store_id = o.store_id)))))));


--
-- Name: order_files users can read allowed order files; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can read allowed order files" ON public.order_files FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.orders o
     JOIN public.profiles p ON ((p.id = auth.uid())))
  WHERE ((o.id = order_files.order_id) AND ((p.role = ANY (ARRAY['office'::text, 'print'::text, 'admin'::text])) OR ((p.role = 'store'::text) AND (p.store_id = o.store_id)))))));


--
-- Name: orders users can read allowed orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can read allowed orders" ON public.orders FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND ((p.role = ANY (ARRAY['office'::text, 'print'::text, 'admin'::text])) OR ((p.role = 'store'::text) AND (p.store_id = orders.store_id)))))));


--
-- Name: SCHEMA app_private; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA app_private TO authenticated;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION assign_order_number(); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.assign_order_number() FROM PUBLIC;


--
-- Name: FUNCTION audit_settings_change(); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.audit_settings_change() FROM PUBLIC;


--
-- Name: FUNCTION can_manage_order(order_store_id uuid); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.can_manage_order(order_store_id uuid) TO authenticated;


--
-- Name: FUNCTION can_select_order(order_store_id uuid, order_has_print boolean); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.can_select_order(order_store_id uuid, order_has_print boolean) TO authenticated;


--
-- Name: FUNCTION conversation_actor_allowed(p_order uuid, p_actor uuid); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.conversation_actor_allowed(p_order uuid, p_actor uuid) FROM PUBLIC;


--
-- Name: FUNCTION current_user_role(); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.current_user_role() TO authenticated;


--
-- Name: FUNCTION current_user_store_id(); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.current_user_store_id() TO authenticated;


--
-- Name: FUNCTION enforce_order_required_fields(); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.enforce_order_required_fields() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_personalisation_approval(); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.invalidate_personalisation_approval() FROM PUBLIC;


--
-- Name: FUNCTION invalidate_print_instructions_approval(); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.invalidate_print_instructions_approval() FROM PUBLIC;


--
-- Name: FUNCTION is_office_like_user(); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.is_office_like_user() TO authenticated;


--
-- Name: FUNCTION is_store_like_user(); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.is_store_like_user() TO authenticated;


--
-- Name: FUNCTION storage_order_id(file_path text); Type: ACL; Schema: app_private; Owner: -
--

GRANT ALL ON FUNCTION app_private.storage_order_id(file_path text) TO authenticated;


--
-- Name: FUNCTION validate_item_personalisation(); Type: ACL; Schema: app_private; Owner: -
--

REVOKE ALL ON FUNCTION app_private.validate_item_personalisation() FROM PUBLIC;


--
-- Name: FUNCTION conversation_action(p_order uuid, p_token text, p_actor uuid, p_action text, p_payload jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.conversation_action(p_order uuid, p_token text, p_actor uuid, p_action text, p_payload jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.conversation_action(p_order uuid, p_token text, p_actor uuid, p_action text, p_payload jsonb) TO service_role;


--
-- Name: FUNCTION public_business_details(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.public_business_details() FROM PUBLIC;
GRANT ALL ON FUNCTION public.public_business_details() TO anon;
GRANT ALL ON FUNCTION public.public_business_details() TO authenticated;
GRANT ALL ON FUNCTION public.public_business_details() TO service_role;


--
-- Name: FUNCTION replace_order_items(p_order_id uuid, p_items jsonb, p_changes jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.replace_order_items(p_order_id uuid, p_items jsonb, p_changes jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.replace_order_items(p_order_id uuid, p_items jsonb, p_changes jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.replace_order_items(p_order_id uuid, p_items jsonb, p_changes jsonb) TO service_role;


--
-- Name: FUNCTION set_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_updated_at() TO anon;
GRANT ALL ON FUNCTION public.set_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.set_updated_at() TO service_role;


--
-- Name: TABLE business_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.business_settings TO authenticated;
GRANT ALL ON TABLE public.business_settings TO service_role;


--
-- Name: COLUMN business_settings.id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(id) ON TABLE public.business_settings TO authenticated;


--
-- Name: COLUMN business_settings.settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(settings) ON TABLE public.business_settings TO authenticated;


--
-- Name: COLUMN business_settings.version; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(version) ON TABLE public.business_settings TO authenticated;


--
-- Name: TABLE dropdown_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.dropdown_settings TO anon;
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.dropdown_settings TO authenticated;
GRANT ALL ON TABLE public.dropdown_settings TO service_role;


--
-- Name: COLUMN dropdown_settings.id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(id) ON TABLE public.dropdown_settings TO anon;
GRANT SELECT(id) ON TABLE public.dropdown_settings TO authenticated;


--
-- Name: COLUMN dropdown_settings.options; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(options) ON TABLE public.dropdown_settings TO anon;
GRANT SELECT(options) ON TABLE public.dropdown_settings TO authenticated;


--
-- Name: COLUMN dropdown_settings.version; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(version) ON TABLE public.dropdown_settings TO anon;
GRANT SELECT(version) ON TABLE public.dropdown_settings TO authenticated;


--
-- Name: TABLE notification_read_state; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.notification_read_state TO anon;
GRANT ALL ON TABLE public.notification_read_state TO authenticated;
GRANT ALL ON TABLE public.notification_read_state TO service_role;


--
-- Name: TABLE order_activity_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_activity_log TO anon;
GRANT ALL ON TABLE public.order_activity_log TO authenticated;
GRANT ALL ON TABLE public.order_activity_log TO service_role;


--
-- Name: TABLE order_conversation_reads; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_conversation_reads TO service_role;


--
-- Name: TABLE order_conversations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_conversations TO service_role;


--
-- Name: TABLE order_files; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_files TO anon;
GRANT ALL ON TABLE public.order_files TO authenticated;
GRANT ALL ON TABLE public.order_files TO service_role;


--
-- Name: TABLE order_items; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_items TO anon;
GRANT ALL ON TABLE public.order_items TO authenticated;
GRANT ALL ON TABLE public.order_items TO service_role;


--
-- Name: TABLE order_messages; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_messages TO service_role;


--
-- Name: SEQUENCE order_messages_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.order_messages_id_seq TO anon;
GRANT ALL ON SEQUENCE public.order_messages_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.order_messages_id_seq TO service_role;


--
-- Name: TABLE orders; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.orders TO anon;
GRANT ALL ON TABLE public.orders TO authenticated;
GRANT ALL ON TABLE public.orders TO service_role;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.profiles TO anon;
GRANT ALL ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;


--
-- Name: TABLE settings_history; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.settings_history TO service_role;
GRANT SELECT ON TABLE public.settings_history TO authenticated;


--
-- Name: SEQUENCE settings_history_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.settings_history_id_seq TO anon;
GRANT ALL ON SEQUENCE public.settings_history_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.settings_history_id_seq TO service_role;


--
-- Name: TABLE stores; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.stores TO anon;
GRANT ALL ON TABLE public.stores TO authenticated;
GRANT ALL ON TABLE public.stores TO service_role;


--
-- Name: TABLE user_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_preferences TO authenticated;
GRANT ALL ON TABLE public.user_preferences TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- PostgreSQL database dump complete
--

\unrestrict UX5I01jqVN6Jmb5fRZQD5ouCNlqLMcY1vKmeVvFHiJdCGd6FdF8K84lhBwUpk59

