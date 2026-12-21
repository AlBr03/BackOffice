\set ON_ERROR_STOP on
-- Run only against the synthetic, unmigrated baseline.
do $$ begin
 if current_user <> 'dev_admin' or current_database() not like 'it_test_%' or inet_server_addr()<>'127.0.0.1' then raise exception 'Expected local test cluster'; end if;
end $$;
insert into auth.users(id) values ('30000000-0000-4000-8000-000000000003');
insert into profiles(id,role) select id,'admin' from auth.users;
insert into stores(name) values ('Original');
insert into business_settings(id,settings) values(1,'{"company":{"name":"Historic"}}');
insert into dropdown_settings(id) values(1);
insert into orders(store_id,club_name,product_description,quantity,tracking_token) select id,'Example','Example',1,'preserved' from stores;
insert into order_items(order_id,product,quantity) select id,'Example',1 from orders;
insert into order_files(order_id,file_path,file_name) select id,id::text||'/proof.pdf','proof.pdf' from orders;
create temp table historic as select id,order_number,tracking_token,updated_at from orders;
set intertex.legacy_slug='original';
\ir ../supabase/migrations/20261221130000_tenants.sql
\ir ../supabase/migrations/20261221140000_delivery.sql
do $$ begin
 if exists(select * from historic except select id,order_number,tracking_token,updated_at from orders)
 or (select count(*) from partner_memberships) <> 1
 or (select count(*) from order_files) <> 1
 or (select settings#>>'{company,name}' from business_settings) is distinct from 'Historic'
 or exists(select from partners where active) or exists(select from email_outbox) then raise exception 'Backfill failed'; end if;
end $$;
\echo 'legacy record checks passed'
