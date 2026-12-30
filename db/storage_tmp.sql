-- ============================================================================
-- تحذير: الملف ده خطر ومتحطش تشغله على production.
-- بيفتح bucket اسمه forsa-app للقراءة والكتابة والمسح لأي حد معاه المفتاح العام،
-- يعني أي حد يقدر يرفع ملفات أو يمسح اللي موجود أو يستخدم المشروع لاستضافة ملفات.
-- اتشغل مرة واحدة وقت التطوير بس، والـbucket والصلاحية اتمسحوا من المشروع.
-- لو محتاج رفع ملفات تاني: اعمل bucket خاص (public = false) وسياسة مربوطة
-- بالجلسة/الدور بتاع التطبيق، مش سياسة مفتوحة لـ anon.
-- ============================================================================
begin;
insert into storage.buckets (id, name, public) values ('forsa-app','forsa-app',true)
on conflict (id) do update set public = true;
drop policy if exists forsa_app_tmp_write on storage.objects;
create policy forsa_app_tmp_write on storage.objects for all to anon
  using (bucket_id = 'forsa-app') with check (bucket_id = 'forsa-app');
commit;
notify pgrst, 'reload schema';
