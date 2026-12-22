-- Only for Supabase Backoffice-demo (xfivejkyjyqxsdzaygxt), SQL Editor.
do $$
declare
  u uuid;
  p uuid;
begin
  if to_regclass('it_demo_before_1142443.profiles') is null
     or not exists (select from public.partners where subdomain='demo' and active)
     or exists (select from public.partners where active and subdomain <> 'demo')
     or exists (select from public.partner_email_settings where enabled)
  then raise exception 'Onverwachte stagingconfiguratie'; end if;

  select id into strict p from public.partners
    where subdomain='testpartner' and not active for update;
  select id into strict u from auth.users
    where email='beheer-testpartner@example.test' and email_confirmed_at is not null
    and deleted_at is null and not is_anonymous for update;

  if exists (select from public.platform_admins where user_id=u)
     or exists (select from public.partner_memberships where user_id=u or partner_id=p)
     or exists (select from public.profiles where id=u or partner_id=p)
     or not exists (select from public.partner_email_settings where partner_id=p and not enabled)
     or (select count(*) from public.stores where partner_id=p) <> 1
  then raise exception 'Onverwachte rechten of partnerinstellingen'; end if;

  insert into public.profiles(id,partner_id,role,full_name)
    values(u,p,'admin','Testpartner Beheer');
  if not exists (select from public.partner_memberships
    where user_id=u and partner_id=p and active and role='admin')
  then raise exception 'Geen beheerderskoppeling'; end if;
  update public.partners set active=true where id=p;
end $$;

select p.subdomain, p.active, m.role, m.active as membership_active,
       e.enabled as mail_enabled
from public.partners p
join public.partner_email_settings e on e.partner_id=p.id
left join public.partner_memberships m on m.partner_id=p.id and
  m.user_id=(select id from auth.users where email='beheer-testpartner@example.test')
order by p.subdomain;
