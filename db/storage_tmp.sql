-- ============================================================================
-- تحذير: متحطش الملف ده على production.
-- الملف بيفتح bucket اسمه forsa-app للكتابة والمسح لأي حد معاه المفتاح العام
-- (سياسة ALL لـ anon على storage.objects).
--
-- الحالة الفعلية على السيرفر (اتأكدت منها ٣٠/١٢/٢٠٢٦):
--   * سياسة forsa_app_tmp_write اتشالت: مفيش أي سياسة على storage.objects،
--     والكتابة المجهولة بترجع 403.
--   * الـbucket نفسه لسه public = true: أي حد عنده لينك الملف يقدر يقراه
--     من غير تسجيل دخول. القراءة لسه مفتوحة لأي حد عنده اللينك.
--   * الـbucket فاضي دلوقتي: صفر ملفات.
--   * اللي كان مرفوع قبل كده 6 ملفات، كلها ملفات التطبيق نفسه
--     (index.html, app.css, app.js, logo-header.svg, favicon.svg, apple-touch-icon.png)
--     وكلها اتمسحت من الباكت.
--
-- المطلوب: قرار من صاحب المشروع إن الـbucket يبقى خاص (public = false)
-- أو يتمسح خالص. ولو محتاج رفع ملفات بعد كده: bucket خاص + سياسة مربوطة
-- بالدور أو الجلسة بتاعة التطبيق، مش سياسة مفتوحة لـ anon.
-- ============================================================================
begin;
insert into storage.buckets (id, name, public) values ('forsa-app','forsa-app',true)
on conflict (id) do update set public = true;
drop policy if exists forsa_app_tmp_write on storage.objects;
create policy forsa_app_tmp_write on storage.objects for all to anon
  using (bucket_id = 'forsa-app') with check (bucket_id = 'forsa-app');
commit;
notify pgrst, 'reload schema';
