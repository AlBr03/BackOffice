\set ON_ERROR_STOP on
begin;
do $$begin
 if inet_server_addr() is distinct from '127.0.0.1'::inet or current_database()<>'it_test_backorders' or current_user<>'dev_admin' then raise exception 'Local fixture only'; end if;
end$$;
insert into stores(id,name) values ('10000000-0000-4000-8000-000000000001','Test');
insert into auth.users(id,email) select id,'print@example.test' from stores;
insert into profiles(id,role) select id,'print' from stores;
insert into orders(id,store_id,club_name,product_description,quantity,has_print)
select lpad(n::text,32,'0')::uuid,id,'Test','Shirt',5,n<>2 from stores cross join generate_series(1,3) n;
insert into order_items(id,order_id,product,quantity) select id,id,'Shirt',5 from orders;
update orders set status='completed',article_status='completed' where id='00000000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001'; b uuid:='00000000-0000-0000-0000-000000000002';
 c uuid:='00000000-0000-0000-0000-000000000003'; r record;
begin
 perform public.manage_print_backorder(a,a,3,'2027-01-03','Test','[0,null,null]');
 for r in select * from (values (a,a,2),(b,b,1),(a,b,1),(c,c,1)) as attempts(o,i,n) loop
   begin
     perform public.manage_print_backorder(r.o,r.i,r.n,null,null,'[0,null,null]');
     raise exception 'Unexpected permission' using errcode='XX000';
   exception when insufficient_privilege or raise_exception then null; end;
 end loop;
 update order_items set quantity=10 where id=a;
 if found then raise exception 'Unexpected edit'; end if;
 if not exists(select from order_items where id=a and quantity=5 and backorder_quantity=3 and backorder_note='Test') then raise exception 'Report failed'; end if;
 perform public.manage_print_backorder(a,a,5,null,'Correctie','[3,"2027-01-03","Test"]');
 perform public.manage_print_backorder(a,a,2,null,'Correctie','[5,null,"Correctie"]');
 perform public.manage_print_backorder(a,a,0,null,null,'[2,null,"Correctie"]');
 perform public.manage_print_backorder(a,a,1,current_date,'Test','[0,null,null]');
 perform public.manage_print_backorder(a,a,0,current_date,'Test',jsonb_build_array(1,current_date,'Test'));
 if not exists(select from order_items where id=a and quantity=5 and backorder_quantity=0 and backorder_note is null and backorder_date is null) then raise exception 'Clear failed'; end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
 begin
   perform public.manage_print_backorder(a,a,1,null,null,'[0,null,null]');
   raise exception 'Unauthorized';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
