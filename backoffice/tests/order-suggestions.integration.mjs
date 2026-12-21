import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const loadPackage = createRequire(import.meta.url)
const { PGlite } = loadPackage('@electric-sql/pglite')
const { pg_trgm } = loadPackage('@electric-sql/pglite/contrib/pg_trgm')
const migration = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('saved order history, literal search, ranking and role isolation', async t => {
  const db = new PGlite({ extensions: { pg_trgm } })
  t.after(() => db.close())
  const policies = migration('20260530_harden_rls_helper_functions')
  const roles = migration('20260701_add_order_manager_role')
  const a = '00000000-0000-0000-0000-000000000001'
  const b = '00000000-0000-0000-0000-000000000002'
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select current_setting('test.uid')::uuid $$;
    create table profiles(id uuid, role text, store_id uuid);
    insert into profiles values ('${a}','store','${a}'), ('${b}','store_manager','${b}');
    create table orders(id serial, store_id uuid, has_print boolean, club_name text,
      accepted_by text, supplier text, customer_email text, created_at timestamptz, status text);
    alter table orders enable row level security;
    grant select on orders to authenticated;
    ${policies.slice(policies.indexOf('create schema'), policies.indexOf('create or replace function app_private.storage_order_id'))}
    ${roles.slice(roles.indexOf('create or replace function'), roles.indexOf('do $$'))}
    grant usage on schema app_private to authenticated;
    ${policies.slice(policies.indexOf('create policy "orders_role_select"'), policies.indexOf('drop policy if exists "orders_role_insert"'))}
  `)
  await db.exec(migration('20261221120000_order_suggestions'))
  const search = async (term, field = 'club_name') =>
    (await db.query('select * from order_suggestions($1,$2)', [field, term])).rows.map(r => r.suggestion)
  await db.exec("set role anon")
  await assert.rejects(search('jo','customer_email'), /permission denied/)
  await db.exec(`set role authenticated; set test.uid = '${a}'`)
  assert.deepEqual(await search('jo'), [])
  await db.exec(`reset role;
    insert into orders values
    (1,'${a}',false,' Joost ','Joris','nike','jo@example.nl, bad@, jane@example.nl','2023-01-01','completed'),
    (2,'${a}',false,'JOOST',' ', 'Nike','Jo@example.nl','2024-01-01','completed'),
    (3,'${a}',true,'Johan','', 'NIKE','bad@@example.nl','2026-01-01','new'),
    (4,'${a}',false,'Jolie',null,' ',null,'2025-01-01','new'),
    (5,'${a}',false,'A Jo%',null,null,null,'2026-02-01','new'),
    (6,'${b}',false,'Jones',null,null,'private@example.nl','2026-03-01','new');
    set role authenticated;`)
  assert.deepEqual(await search('jO'), ['JOOST','Johan','Jolie','A Jo%'])
  assert.deepEqual(await search('%'), ['A Jo%'])
  assert.deepEqual(await search('jo','accepted_by'), ['Joris'])
  assert.deepEqual(await search('ik','supplier'), ['NIKE'])
  assert.deepEqual(await search('@','customer_email'), ['Jo@example.nl','jane@example.nl'])
  assert.deepEqual(await search('jo','status'), [])
  await db.exec(`set test.uid = '${b}'`)
  assert.deepEqual(await search('jo'), ['Jones'])
  await db.exec(`reset role; update profiles set role='print'; set role authenticated`)
  assert.deepEqual(await search('jo'), ['Johan'])
  await db.exec(`reset role; update profiles set role='order_manager';
    update orders set club_name='New Name' where id=6; set role authenticated`)
  assert.deepEqual(await search('jones'), [])
  assert.deepEqual(await search('new'), ['New Name'])
  assert.equal((await search('jo')).length, 4)
  await db.exec(`reset role; insert into orders(club_name,store_id)
    select 'New ' || n, '${a}' from generate_series(1,10) n; set role authenticated`)
  assert.equal((await search('new')).length, 8)
})
