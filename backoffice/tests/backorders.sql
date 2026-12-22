\set ON_ERROR_STOP on
begin;
do $$begin
 if inet_server_addr() is distinct from '127.0.0.1'::inet or current_database()<>'it_test_backorders' or current_user<>'dev_admin' then raise exception 'Local fixture only'; end if;
end$$;
insert into stores(id,name) values ('10000000-0000-4000-8000-000000000001','A'),('10000000-0000-4000-8000-000000000002','B');
insert into auth.users(id,email) select id,name||'@example.test' from stores;
insert into profiles(id,store_id,role) select id,id,'store' from stores;
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
do $$
declare
  o uuid; i uuid; v integer;
  draft jsonb := jsonb_build_object('store_id',auth.uid(),'club_name','Test','quantity',15,
    'product_description','Shirt','article_order_responsibility','order_manager','article_out_of_stock',false,
    'article_delivery_reminder_days_before',2,'has_print',false,'partial_ready',true,'article_status','new','status','new');
  lines jsonb := '[{"product":"Shirt","size":"S","quantity":10},{"product":"Shirt","size":"XL","quantity":5,"backorder_quantity":5,"backorder_date":"2027-01-03","backorder_note":"Test"}]';
  previous jsonb;
begin
  o := create_order_with_items(draft,lines);
  select id into strict i from order_items where order_id=o and backorder_quantity=5;
  select personalisation_version into v from orders where id=o;
  begin
    update orders set article_status='completed' where id=o;
    raise exception 'Completion not blocked';
  exception when check_violation then null; end;
  begin
    update order_items set backorder_quantity=6 where id=i;
    raise exception 'Excess not blocked';
  exception when check_violation then null; end;
  previous := jsonb_build_object('previous_backorders',jsonb_build_object(i::text,jsonb_build_array(5,'2027-01-03','Test')));
  lines := jsonb_set(lines,'{1,backorder_quantity}','2');
  perform replace_order_items(o,lines,previous);
  if not exists(select from order_items where id=i and backorder_quantity=2 and quantity=5)
     or not exists(select from orders where id=o and personalisation_version=v and partial_ready)
    then raise exception 'Partial receipt failed'; end if;
  begin
    perform replace_order_items(o,lines,previous);
    raise exception 'Stale update permitted';
  exception when raise_exception then if sqlerrm not like 'De naleveringen%' then raise; end if; end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  if exists(select from order_items where order_id=o) or exists(select from orders where id=o) then raise exception 'Cross-store read'; end if;
  begin
    perform replace_order_items(o,lines,previous);
    raise exception 'Cross-store edit';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  perform replace_order_items(o,'[{"product":"Shirt","size":"S","quantity":10},{"product":"Shirt","size":"XL","quantity":5}]',
    jsonb_set(previous,array['previous_backorders',i::text,'0'],'2') || '{"partial_ready":false}'::jsonb);
  update orders set article_status='completed',status='completed' where id=o;
  if not exists(select from orders where id=o and status='completed') then raise exception 'Completion failed'; end if;
  begin
    update order_items set backorder_quantity=1 where id=i;
    raise exception 'Completed order received open line';
  exception when check_violation then null; end;
end$$;
rollback;
