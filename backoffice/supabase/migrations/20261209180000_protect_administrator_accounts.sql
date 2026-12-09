begin;

create function app_private.protect_administrator_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_role text;
begin
  select role into account_role from public.profiles where id = old.id for update;
  if account_role = 'admin' and auth.uid() is distinct from old.id then
    raise insufficient_privilege using message = 'Alleen de beheerder kan het eigen account verwijderen.';
  end if;
  return old;
end;
$$;

create trigger protect_administrator_auth_user
before delete on auth.users
for each row execute function app_private.protect_administrator_auth_user();

create function app_private.protect_administrator_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from auth.users where id = old.id) then
      raise insufficient_privilege using message = 'Verwijder het beheerderaccount via Accountbeheer.';
    end if;
    return old;
  end if;

  if new.id is distinct from old.id or (
    new.role is distinct from old.role and auth.uid() is distinct from old.id
  ) then
    raise insufficient_privilege using message = 'Alleen de beheerder kan de eigen rol wijzigen.';
  end if;
  return new;
end;
$$;

create trigger protect_administrator_profile
before update or delete on public.profiles
for each row when (old.role = 'admin')
execute function app_private.protect_administrator_profile();

create function public.delete_own_administrator_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
begin
  if account_id is null or not exists (
    select 1 from public.profiles where id = account_id and role = 'admin'
  ) then
    raise insufficient_privilege using message = 'Alleen de beheerder kan het eigen account verwijderen.';
  end if;

  delete from auth.users where id = account_id;
end;
$$;

revoke all on function public.delete_own_administrator_account() from public, anon, service_role;
grant execute on function public.delete_own_administrator_account() to authenticated;

commit;
