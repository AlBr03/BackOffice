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
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
set local request.headers='{"x-intertex-partner":"testpartner"}';
select submit_order('{"store_id":"10000000-0000-4000-8000-000000000002","club_name":"Private","product_description":"Shirt","quantity":1}', '[{"product":"Shirt","quantity":1}]',gen_random_uuid()) as other_id \gset
insert into storage.objects values('print-files',:'other_id'||'/other.pdf');
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
do $$begin
 if exists(select from orders) or exists(select from stores) then raise exception 'Wrong hostname'; end if;
end$$;
set local request.headers='{"x-intertex-partner":"demo"}';
do $$
declare a uuid:=auth.uid(); b uuid:='10000000-0000-4000-8000-000000000002'; submission uuid:=gen_random_uuid();
 doc jsonb:=jsonb_build_object('store_id',a,'club_name','Demo','product_description','Shirt','quantity',1);
 items jsonb:='[{"product":"Shirt","quantity":1}]'; result uuid;
begin
 if exists(select from orders) or exists(select from order_items) or exists(select from storage.objects)
 or (select count(*) from profiles)<>2 or (select count(*) from business_settings)<>1
 or exists(select from order_suggestions('club_name','Private')) then raise exception 'Read leak'; end if;
 update business_settings set version=1 where partner_id=b;
 if found then raise exception 'Settings leak'; end if;
 delete from storage.objects where bucket_id='print-files';
 if found then raise exception 'Storage leak'; end if;
 begin
  perform submit_order(doc||jsonb_build_object('store_id',b),items,submission);
  raise exception 'Store leak';
 exception when insufficient_privilege then null; end;
 begin
  perform submit_order(doc,'[{"quantity":1}]',submission);
  raise exception 'Invalid order saved';
 exception when not_null_violation then null; end;
 if exists(select from orders) then raise exception 'Partial order'; end if;
 result:=submit_order(doc,items,submission);
 if result is distinct from submit_order(doc,items,submission) or (select count(*) from order_items)<>1 then raise exception 'Duplicate'; end if;
 insert into storage.objects values('print-files',result||'/ours.pdf');
 begin
  insert into order_files(order_id,file_path,file_name) values(result,b||'/other.pdf','other');
  raise exception 'Wrong path';
 exception when check_violation or insufficient_privilege then null; end;
 begin
  update orders set store_id=b where id=result;
  raise exception 'Cross tenant reference';
 exception when foreign_key_violation or insufficient_privilege then null; end;
 begin
  perform 1 from email_outbox;
  raise exception 'Can access mail';
 exception when insufficient_privilege then null; end;
end$$;
set local request.jwt.claim.sub='30000000-0000-4000-8000-000000000003';
do $$begin
 if (select count(*) from orders)<>1 or exists(select from orders where club_name='Private')
 or (select count(*) from storage.objects)<>1 then raise exception 'Employee visibility'; end if;
 update profiles set role='admin' where id=auth.uid();
 if found then raise exception 'Role escalation'; end if;
 begin
  insert into stores(name,partner_id) values ('Forbidden','10000000-0000-4000-8000-000000000002');
  raise exception 'Store write allowed';
 exception when insufficient_privilege then null; end;
end$$;
set local request.headers='{"x-intertex-partner":"testpartner"}';
do $$begin
 if exists(select from profiles) or exists(select from orders) or exists(select from business_settings)
 then raise exception 'Employee wrong host'; end if;
end$$;
reset role;
update partner_memberships set active=false where user_id=auth.uid();
set local request.headers='{"x-intertex-partner":"demo"}';
set local role authenticated;
do $$begin
 if exists(select from orders) or exists(select from storage.objects) then raise exception 'Disabled employee'; end if;
end$$;
reset role;
set constraints all immediate;
set local role service_role;
do $$ declare first_job public.email_outbox; second_job public.email_outbox;
begin
 if not active_staff_address('10000000-0000-4000-8000-000000000001','demo@example.test')
 or active_staff_address('10000000-0000-4000-8000-000000000002','demo@example.test')
 or recovery_allowed('testpartner','demo@example.test') then raise exception 'Mail routing leak'; end if;
 if (select count(*) from email_outbox)<>2 then raise exception 'Wrong event count'; end if;
 select * into first_job from claim_mail();
 select * into second_job from claim_mail();
 if first_job.id=second_job.id or exists(select from claim_mail()) then raise exception 'Double claim'; end if;
 if finish_mail(first_job.id,gen_random_uuid(),'accepted',null,null) then raise exception 'Bad lease'; end if;
 perform finish_mail(first_job.id,first_job.lease,'retry',null,'temporary');
 perform finish_mail(second_job.id,second_job.lease,'mock',null,null);
 if (select count(*) from email_delivery_log)<>2 or exists(select from claim_mail()) then raise exception 'Retry failure'; end if;
 update email_outbox set available_at=now() where id=first_job.id;
 if (select attempts from claim_mail()) is distinct from 2 then raise exception 'Retry not reclaimed'; end if;
end$$;
rollback;
\echo 'tenant security tests passed'
