\set ON_ERROR_STOP on
begin;
do $$begin
 if inet_server_addr() is distinct from '127.0.0.1'::inet or current_database() not like 'it_test_%' then raise exception 'Local only'; end if;
end$$;
insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000001','owner@example.test'),
 ('10000000-0000-4000-8000-000000000002','shop@example.test');
insert into platform_admins(user_id) values ('10000000-0000-4000-8000-000000000001');
set local role service_role;
select platform_provision('10000000-0000-4000-8000-000000000001','Sport','sport','Contact','contact@example.test','','Sport','#164196','Beheer','shop@example.test','Winkel') as pid \gset
select id as iid from partner_invites where partner_id=:'pid' \gset
reset role;
update auth.users set raw_app_meta_data=jsonb_build_object('intertex_invitation',:'iid'::text) where email='shop@example.test';
set local role service_role;
do $$
declare owner uuid:='10000000-0000-4000-8000-000000000001'; u uuid:='10000000-0000-4000-8000-000000000002';
 pid uuid; iid uuid; slug text;
begin
 select partner_id,id into strict pid,iid from partner_invites;
 if platform_attach(owner,pid,iid) is distinct from u or platform_attach(owner,pid,iid) is distinct from u then raise exception 'Retry failed'; end if;
 if not exists(select from platform_overview(owner) where id=pid and admins=1 and not active and not sending)
  or exists(select from platform_overview(u)) then raise exception 'Invalid overview'; end if;
 begin
  perform platform_provision(u,'Evil','evil','Contact','x@example.test','','B','#164196','B','b@example.test','A');
  raise exception 'Partner provisioned';
 exception when insufficient_privilege then null; end;
 update partners set subdomain='sport-new' where id=pid;
 foreach slug in array array['admin','api','www','sport','sport-new','login'] loop
  begin
   perform platform_provision(owner,'Duplicate',slug,'Contact','x@example.test','','B','#164196','B','b@example.test','A');
   raise exception 'Reserved host accepted' using errcode='XX000';
  exception when check_violation or unique_violation or raise_exception then null; end;
 end loop;
 if (select count(*) from partners)<>1 then raise exception 'Partial creation'; end if;
 update partners set active=true where id=pid;
end$$;
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
set local request.headers='{"x-intertex-partner":"sport-new"}';
do $$begin
 if app_private.tenant() is null then raise exception 'Not activated'; end if;
 begin
  perform public.platform_overview('10000000-0000-4000-8000-000000000001');
  raise exception 'RPC exposed';
 exception when insufficient_privilege then null; end;
 begin
  delete from public.platform_audit;
  raise exception 'Audit exposed';
 exception when insufficient_privilege then null; end;
end$$;
reset role;
update partners set active=false where id=:'pid';
set local role authenticated;
do $$begin
 if app_private.tenant() is not null or exists(select from stores) then raise exception 'Deactivation failed'; end if;
 begin
  perform submit_order('{}','[{}]',gen_random_uuid());
  raise exception 'Disabled partner wrote data' using errcode='XX000';
 exception when raise_exception then null; end;
end$$;
reset role;
update partners set active=true where id=:'pid';
set local role authenticated;
do $$begin if (select count(*) from stores)<>1 then raise exception 'Data lost'; end if; end$$;
rollback;
