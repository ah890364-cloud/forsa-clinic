begin;
insert into storage.buckets (id, name, public) values ('forsa-app','forsa-app',true)
on conflict (id) do update set public = true;
drop policy if exists forsa_app_tmp_write on storage.objects;
create policy forsa_app_tmp_write on storage.objects for all to anon
  using (bucket_id = 'forsa-app') with check (bucket_id = 'forsa-app');
commit;
notify pgrst, 'reload schema';
