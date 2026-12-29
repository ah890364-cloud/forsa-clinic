begin;
drop policy if exists forsa_app_tmp_write on storage.objects;
delete from storage.objects where bucket_id = 'forsa-app';
delete from storage.buckets where id = 'forsa-app';
commit;
select
 (select count(*) from public.sessions where length(token_hash) <> 64) as bad_hashes,
 (select count(*) from public.sessions where token_hash = 'cdffa393b6ffcaa6f9962bc7b543a09cdc52b522224fce430816a5652b10e911') as raw_token_rows,
 (select count(*) from public.staff where password_hash is not null and password_hash not like '$2a$10$%') as non_bcrypt,
 (select count(*) from public.login_throttle) as throttle_rows,
 (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and has_table_privilege('anon', c.oid, 'select')) as anon_readable_tables,
 (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity) as rls_tables,
 (select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon', p.oid, 'execute')) as anon_funcs;
