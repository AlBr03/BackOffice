begin;

drop policy if exists "print_files_authenticated_select" on storage.objects;
create policy "print_files_authenticated_select" on storage.objects
for select to authenticated
using (
  bucket_id = 'print-files'
  and exists (
    select 1
    from public.order_files
    join public.orders on orders.id = order_files.order_id
    where order_files.file_path = storage.objects.name
      and app_private.can_select_order(orders.store_id, orders.has_print)
  )
);

drop policy if exists "print_files_authenticated_insert" on storage.objects;
create policy "print_files_authenticated_insert" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'print-files'
  and exists (
    select 1
    from public.orders
    where orders.id = app_private.storage_order_id(storage.objects.name)
      and app_private.can_select_order(orders.store_id, orders.has_print)
  )
);

drop policy if exists "print_files_office_delete" on storage.objects;
create policy "print_files_office_delete" on storage.objects
for delete to authenticated
using (
  bucket_id = 'print-files'
  and app_private.is_office_like_user()
);

commit;
