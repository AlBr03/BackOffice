\set ON_ERROR_STOP on
begin;
insert into public.partners(id,subdomain,name,active) values
 ('10000000-0000-4000-8000-000000000001','demo','Demo',true),
 ('10000000-0000-4000-8000-000000000002','testpartner','Test',true);
insert into auth.users(id) select id from partners;
update auth.users u set email=p.subdomain||'@example.test' from partners p where p.id=u.id;
insert into profiles(id,partner_id,role) select id,id,'admin' from partners;
insert into stores(id,name,partner_id) select id,'Common name',id from partners;
insert into auth.users(id,email) values ('30000000-0000-4000-8000-000000000003','staff@example.test');
insert into profiles(id,partner_id,role,store_id)
 select '30000000-0000-4000-8000-000000000003',id,'store',id from partners where subdomain='demo';
update partner_email_settings set notification_email=(select subdomain from partners where id=partner_id)||'@example.test',enabled=true;

insert into auth.users(id,email) values ('40000000-0000-4000-8000-000000000004','printer@example.test');
insert into profiles(id,partner_id,role) select '40000000-0000-4000-8000-000000000004',id,'print' from partners where subdomain='demo';
set local role authenticated;
do $$
declare u uuid; o uuid; i uuid; prev_item uuid; prev_order uuid; slug text; lines jsonb;
begin
 foreach slug in array array['testpartner','demo'] loop
  u:=case when slug='demo' then '10000000-0000-4000-8000-000000000001'::uuid else '10000000-0000-4000-8000-000000000002'::uuid end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.headers',json_build_object('x-intertex-partner',slug)::text,true);
  lines:='[{"product":"Shirt","size":"XL","quantity":5,"backorder_quantity":5}]';
  o:=submit_order(jsonb_build_object('store_id',u,'club_name','Club','quantity',5,'product_description','Shirt','has_print',true),lines,gen_random_uuid());
  if (select count(*) from orders where order_number='100000' and id=o)<>1 or
     (select count(*) from orders where order_number='100000')<>1 then raise exception 'Number isolation failed'; end if;
  begin
   update orders set order_number='123456' where id=o;
   raise exception 'Order renumbered';
  exception when raise_exception then if sqlerrm <> 'Immutable order identity' then raise; end if; end;
  select id into strict i from order_items where order_id=o and partner_id=u and backorder_quantity=5;
  begin
   update orders set status='completed' where id=o;
   raise exception 'Unexpected completion';
  exception when check_violation then null; end;
  perform replace_order_items(o,jsonb_set(lines,'{0,backorder_quantity}','2'),
   jsonb_build_object('previous_backorders',jsonb_build_object(i::text,jsonb_build_array(5,null,null))));
  if not exists(select from order_items where id=i and backorder_quantity=2) then raise exception 'Receipt lost'; end if;
  if prev_item is not null then
   if exists(select from order_items where id=prev_item) then raise exception 'Cross-tenant read'; end if;
   begin
    perform replace_order_items(prev_order,lines,'{}');
    raise exception 'Cross-tenant edit';
   exception when insufficient_privilege then null; end;
   perform set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000004',true);
   begin
    perform manage_print_backorder(prev_order,prev_item,0,null,null,'[2,null,null]');
    raise exception 'Cross-tenant print';
   exception when insufficient_privilege then null; end;
   perform manage_print_backorder(o,i,0,null,null,'[2,null,null]');
   perform set_config('request.jwt.claim.sub',u::text,true);
   update orders set status='completed',article_status='completed', print_status='completed' where id=o;
  end if;
  prev_item:=i;prev_order:=o;
 end loop;
end$$;
reset role;
do $$begin
 if (select count(*) from orders where order_number='100000')<>2 then raise exception 'Shared counter'; end if;
 if has_table_privilege('authenticated','public.partner_numbers','SELECT') then raise exception 'Counter exposed'; end if;
end$$;
update partner_numbers set next_number=345678 where partner_id='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare u uuid:='10000000-0000-4000-8000-000000000001'; o uuid; submission uuid:=gen_random_uuid();
begin
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.headers','{"x-intertex-partner":"demo"}',true);
 for n in 1..2 loop
  o:=submit_order(jsonb_build_object('store_id',u,'club_name','Club','quantity',1,'product_description','Shirt','has_print',false),
    '[{"product":"Shirt","size":"XL","quantity":1}]',submission);
  if not exists(select from orders where id=o and order_number='345678') then raise exception 'Start or retry failed'; end if;
 end loop;
end$$;
reset role;
do $$begin
 if (select next_number from partner_numbers where partner_id='10000000-0000-4000-8000-000000000002')<>100001
 or (select next_number from partner_numbers where partner_id='10000000-0000-4000-8000-000000000001')<>345679
 then raise exception 'Counter drift'; end if;
end$$;
rollback;
