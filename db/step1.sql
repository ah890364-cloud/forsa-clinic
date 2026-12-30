-- ============================================================================
-- مركز الفرصة · تطبيق الفريق
-- الخطوة 1: الحسابات والصلاحيات
-- كل التحقق من الصلاحيات بيحصل هنا في قاعدة البيانات، مش في الواجهة.
-- ============================================================================
begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) الجداول
-- ---------------------------------------------------------------------------
create table if not exists public.staff (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null,
  code_norm            text generated always as (lower(btrim(code))) stored,
  full_name            text not null,
  role                 text not null check (role in ('manager','doctor','nurse')),
  job_title            text,
  active               boolean not null default true,
  password_hash        text,
  must_change_password boolean not null default true,
  failed_attempts      integer not null default 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),
  created_by           uuid references public.staff(id),
  updated_at           timestamptz not null default now()
);

create unique index if not exists staff_code_norm_key on public.staff (code_norm);

create table if not exists public.sessions (
  token_hash text primary key,
  staff_id   uuid not null references public.staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked    boolean not null default false
);
create index if not exists sessions_staff_idx on public.sessions (staff_id);

create table if not exists public.audit_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  actor_id   uuid,
  actor_code text,
  action     text not null,
  target_code text,
  details    jsonb not null default '{}'::jsonb
);
create index if not exists audit_log_at_idx on public.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- 2) قفل الجداول: مفيش وصول مباشر لأي حد من برة.
--    RLS مفعّل من غير أي policy = كل قراءة/كتابة مباشرة مرفوضة.
--    الوصول الوحيد هو من خلال الدوال تحت (وكلها بتتحقق من التوكن والدور).
-- ---------------------------------------------------------------------------
alter table public.staff      enable row level security;
alter table public.sessions   enable row level security;
alter table public.audit_log  enable row level security;

revoke all on public.staff     from anon, authenticated;
revoke all on public.sessions  from anon, authenticated;
revoke all on public.audit_log from anon, authenticated;
revoke all on sequence public.audit_log_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) دوال داخلية
-- ---------------------------------------------------------------------------
create or replace function public._norm_code(p text)
returns text language sql immutable as $$
  select lower(btrim(coalesce(p,'')));
$$;

create or replace function public._check_role(p_role text)
returns text language plpgsql immutable as $$
begin
  if p_role is null or p_role not in ('manager','doctor','nurse') then
    raise exception 'BAD_ROLE' using errcode = '22023';
  end if;
  return p_role;
end $$;

create or replace function public._check_code(p_code text)
returns text language plpgsql immutable as $$
declare v text := btrim(coalesce(p_code,''));
begin
  if v !~ '^[A-Za-z0-9._-]{3,32}$' then
    raise exception 'BAD_CODE' using errcode = '22023';
  end if;
  return v;
end $$;

create or replace function public._check_password(p_password text, p_code text)
returns text language plpgsql immutable as $$
begin
  if p_password is null or length(p_password) < 8 then
    raise exception 'WEAK_PASSWORD' using errcode = '22023';
  end if;
  if p_code is not null and lower(p_password) = lower(btrim(p_code)) then
    raise exception 'WEAK_PASSWORD' using errcode = '22023';
  end if;
  return p_password;
end $$;

-- التوكن -> صاحب الحساب، أو رفض
create or replace function public._require_session(p_token text)
returns public.staff
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staff public.staff;
begin
  if p_token is null or length(p_token) < 40 then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select s.* into v_staff
    from public.sessions se
    join public.staff s on s.id = se.staff_id
   where se.token_hash = encode(extensions.digest(p_token,'sha256'),'hex')
     and se.revoked = false
     and se.expires_at > now();
  if not found then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if not v_staff.active then
    raise exception 'ACCOUNT_DISABLED' using errcode = '28000';
  end if;
  return v_staff;
end $$;

create or replace function public._require_manager(p_token text)
returns public.staff
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staff public.staff;
begin
  v_staff := public._require_session(p_token);
  if v_staff.role <> 'manager' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v_staff;
end $$;

create or replace function public._staff_json(s public.staff)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'id', s.id, 'code', s.code, 'full_name', s.full_name, 'role', s.role,
    'job_title', s.job_title, 'active', s.active,
    'must_change_password', s.must_change_password,
    'last_login_at', s.last_login_at, 'created_at', s.created_at,
    'has_password', s.password_hash is not null,
    'locked', (s.locked_until is not null and s.locked_until > now())
  );
$$;

-- ---------------------------------------------------------------------------
-- 4) الدخول والخروج
-- ---------------------------------------------------------------------------
create or replace function public.clinic_login(p_code text, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_staff public.staff;
  v_code  text := public._norm_code(p_code);
  v_token text;
  v_exp   timestamptz := now() + interval '12 hours';
  -- bcrypt hash صالح (لكلمة سر عشوائية) بنستخدمه لمقارنة وهمية لو الكود مش موجود،
  -- عشان وقت الرد ما يفرقش بين «كود غلط» و«باسورد غلط».
  c_dummy constant text := '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
begin
  if v_code = '' or coalesce(p_password,'') = '' then
    raise exception 'BAD_CREDENTIALS' using errcode = '28P01';
  end if;

  select * into v_staff from public.staff where code_norm = v_code;

  if not found then
    perform extensions.crypt(coalesce(p_password,'x'), c_dummy);
    insert into public.audit_log(actor_code, action, details)
      values (left(v_code,32), 'login_failed', jsonb_build_object('reason','unknown_code'));
    raise exception 'BAD_CREDENTIALS' using errcode = '28P01';
  end if;

  if v_staff.locked_until is not null and v_staff.locked_until > now() then
    insert into public.audit_log(actor_id, actor_code, action)
      values (v_staff.id, v_staff.code, 'login_locked');
    raise exception 'LOCKED' using errcode = '28P01';
  end if;

  if v_staff.password_hash is null then
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'login_failed', jsonb_build_object('reason','no_password'));
    raise exception 'BAD_CREDENTIALS' using errcode = '28P01';
  end if;

  if extensions.crypt(coalesce(p_password,'x'), v_staff.password_hash) <> v_staff.password_hash then
    update public.staff
       set failed_attempts = failed_attempts + 1,
           locked_until = case when failed_attempts + 1 >= 5
                               then now() + interval '10 minutes' else locked_until end,
           updated_at = now()
     where id = v_staff.id;
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'login_failed', jsonb_build_object('reason','bad_password'));
    raise exception 'BAD_CREDENTIALS' using errcode = '28P01';
  end if;

  if not v_staff.active then
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'login_failed', jsonb_build_object('reason','disabled'));
    raise exception 'ACCOUNT_DISABLED' using errcode = '28P01';
  end if;

  update public.staff
     set failed_attempts = 0, locked_until = null, last_login_at = now(), updated_at = now()
   where id = v_staff.id;
  select * into v_staff from public.staff where id = v_staff.id;

  v_token := encode(extensions.gen_random_bytes(32),'hex');
  insert into public.sessions(token_hash, staff_id, expires_at)
    values (encode(extensions.digest(v_token,'sha256'),'hex'), v_staff.id, v_exp);

  -- تنظيف الجلسات القديمة
  delete from public.sessions where expires_at < now() - interval '7 days';

  insert into public.audit_log(actor_id, actor_code, action)
    values (v_staff.id, v_staff.code, 'login_ok');

  return jsonb_build_object(
    'token', v_token,
    'expires_at', v_exp,
    'staff', public._staff_json(v_staff)
  );
end $$;

create or replace function public.clinic_logout(p_token text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staff public.staff;
begin
  v_staff := public._require_session(p_token);
  update public.sessions set revoked = true
   where token_hash = encode(extensions.digest(p_token,'sha256'),'hex');
  insert into public.audit_log(actor_id, actor_code, action)
    values (v_staff.id, v_staff.code, 'logout');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.clinic_me(p_token text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staff public.staff;
begin
  v_staff := public._require_session(p_token);
  return public._staff_json(v_staff);
end $$;

-- الموظف يغيّر كلمة سره بنفسه
create or replace function public.clinic_change_password(p_token text, p_old_password text, p_new_password text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staff public.staff;
begin
  v_staff := public._require_session(p_token);
  if v_staff.password_hash is null
     or extensions.crypt(coalesce(p_old_password,'x'), v_staff.password_hash) <> v_staff.password_hash then
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'password_change_failed', jsonb_build_object('reason','bad_old'));
    raise exception 'BAD_OLD_PASSWORD' using errcode = '28P01';
  end if;
  perform public._check_password(p_new_password, v_staff.code);
  update public.staff
     set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf',10)),
         must_change_password = false, updated_at = now()
   where id = v_staff.id;
  -- باقي الجلسات تتقفل، والجلسة الحالية تكمل
  update public.sessions set revoked = true
   where staff_id = v_staff.id
     and token_hash <> encode(extensions.digest(p_token,'sha256'),'hex');
  insert into public.audit_log(actor_id, actor_code, action)
    values (v_staff.id, v_staff.code, 'password_changed');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 5) إدارة الفريق (مدير فقط)
-- ---------------------------------------------------------------------------
create or replace function public.clinic_list_staff(p_token text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me public.staff; v_rows jsonb;
begin
  v_me := public._require_manager(p_token);
  select coalesce(jsonb_agg(public._staff_json(s) order by
           case s.role when 'manager' then 1 when 'doctor' then 2 else 3 end, s.full_name), '[]'::jsonb)
    into v_rows
    from public.staff s;
  return jsonb_build_object('staff', v_rows, 'count', jsonb_array_length(v_rows));
end $$;

create or replace function public.clinic_create_staff(
  p_token text, p_code text, p_full_name text, p_role text, p_job_title text, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me public.staff;
  v_code text := public._check_code(p_code);
  v_role text := public._check_role(p_role);
  v_new public.staff;
begin
  v_me := public._require_manager(p_token);
  if btrim(coalesce(p_full_name,'')) = '' then
    raise exception 'BAD_NAME' using errcode = '22023';
  end if;
  perform public._check_password(p_password, v_code);
  if exists (select 1 from public.staff where code_norm = public._norm_code(v_code)) then
    raise exception 'CODE_TAKEN' using errcode = '23505';
  end if;

  insert into public.staff(code, full_name, role, job_title, active, password_hash,
                           must_change_password, created_by)
  values (v_code, btrim(p_full_name), v_role, nullif(btrim(coalesce(p_job_title,'')),''), true,
          extensions.crypt(p_password, extensions.gen_salt('bf',10)), true, v_me.id)
  returning * into v_new;

  insert into public.audit_log(actor_id, actor_code, action, target_code, details)
    values (v_me.id, v_me.code, 'staff_created', v_new.code,
            jsonb_build_object('role', v_new.role, 'name', v_new.full_name));

  return public._staff_json(v_new);
end $$;

create or replace function public.clinic_update_staff(
  p_token text, p_staff_id uuid, p_full_name text, p_role text, p_job_title text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me public.staff; v_target public.staff; v_role text := public._check_role(p_role);
begin
  v_me := public._require_manager(p_token);
  select * into v_target from public.staff where id = p_staff_id;
  if not found then raise exception 'NOT_FOUND' using errcode = '22023'; end if;
  if btrim(coalesce(p_full_name,'')) = '' then raise exception 'BAD_NAME' using errcode = '22023'; end if;
  if v_target.id = v_me.id and v_role <> 'manager' then
    raise exception 'CANNOT_DEMOTE_SELF' using errcode = '22023';
  end if;

  update public.staff
     set full_name = btrim(p_full_name),
         role = v_role,
         job_title = nullif(btrim(coalesce(p_job_title,'')),''),
         updated_at = now()
   where id = p_staff_id
  returning * into v_target;

  insert into public.audit_log(actor_id, actor_code, action, target_code, details)
    values (v_me.id, v_me.code, 'staff_updated', v_target.code,
            jsonb_build_object('role', v_target.role, 'name', v_target.full_name));

  return public._staff_json(v_target);
end $$;

create or replace function public.clinic_set_active(p_token text, p_staff_id uuid, p_active boolean)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me public.staff; v_target public.staff;
begin
  v_me := public._require_manager(p_token);
  select * into v_target from public.staff where id = p_staff_id;
  if not found then raise exception 'NOT_FOUND' using errcode = '22023'; end if;
  if v_target.id = v_me.id and p_active = false then
    raise exception 'CANNOT_DISABLE_SELF' using errcode = '22023';
  end if;

  update public.staff set active = p_active, updated_at = now()
   where id = p_staff_id returning * into v_target;

  if p_active = false then
    update public.sessions set revoked = true where staff_id = p_staff_id;
  end if;

  insert into public.audit_log(actor_id, actor_code, action, target_code, details)
    values (v_me.id, v_me.code, case when p_active then 'staff_enabled' else 'staff_disabled' end,
            v_target.code, '{}'::jsonb);

  return public._staff_json(v_target);
end $$;

create or replace function public.clinic_reset_password(p_token text, p_staff_id uuid, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me public.staff; v_target public.staff;
begin
  v_me := public._require_manager(p_token);
  select * into v_target from public.staff where id = p_staff_id;
  if not found then raise exception 'NOT_FOUND' using errcode = '22023'; end if;
  perform public._check_password(p_password, v_target.code);

  update public.staff
     set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf',10)),
         must_change_password = true, failed_attempts = 0, locked_until = null, updated_at = now()
   where id = p_staff_id returning * into v_target;

  update public.sessions set revoked = true where staff_id = p_staff_id;

  insert into public.audit_log(actor_id, actor_code, action, target_code)
    values (v_me.id, v_me.code, 'password_reset', v_target.code);

  return public._staff_json(v_target);
end $$;

create or replace function public.clinic_audit_tail(p_token text, p_limit integer default 50)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me public.staff; v_rows jsonb;
begin
  v_me := public._require_manager(p_token);
  select coalesce(jsonb_agg(jsonb_build_object(
           'at', a.at, 'action', a.action, 'actor_code', a.actor_code,
           'target_code', a.target_code, 'details', a.details) order by a.at desc), '[]'::jsonb)
    into v_rows
    from (select * from public.audit_log order by at desc limit greatest(1, least(coalesce(p_limit,50), 200))) a;
  return jsonb_build_object('entries', v_rows);
end $$;

-- ---------------------------------------------------------------------------
-- 6) الصلاحيات: الدوال بس، والجداول ممنوعة
-- ---------------------------------------------------------------------------
revoke all on function public._norm_code(text) from public, anon, authenticated;
revoke all on function public._check_role(text) from public, anon, authenticated;
revoke all on function public._check_code(text) from public, anon, authenticated;
revoke all on function public._check_password(text,text) from public, anon, authenticated;
revoke all on function public._require_session(text) from public, anon, authenticated;
revoke all on function public._require_manager(text) from public, anon, authenticated;
revoke all on function public._staff_json(public.staff) from public, anon, authenticated;

revoke all on function public.clinic_login(text,text) from public, anon, authenticated;
revoke all on function public.clinic_logout(text) from public, anon, authenticated;
revoke all on function public.clinic_me(text) from public, anon, authenticated;
revoke all on function public.clinic_change_password(text,text,text) from public, anon, authenticated;
revoke all on function public.clinic_list_staff(text) from public, anon, authenticated;
revoke all on function public.clinic_create_staff(text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.clinic_update_staff(text,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.clinic_set_active(text,uuid,boolean) from public, anon, authenticated;
revoke all on function public.clinic_reset_password(text,uuid,text) from public, anon, authenticated;
revoke all on function public.clinic_audit_tail(text,integer) from public, anon, authenticated;

grant execute on function public.clinic_login(text,text) to anon;
grant execute on function public.clinic_logout(text) to anon;
grant execute on function public.clinic_me(text) to anon;
grant execute on function public.clinic_change_password(text,text,text) to anon;
grant execute on function public.clinic_list_staff(text) to anon;
grant execute on function public.clinic_create_staff(text,text,text,text,text,text) to anon;
grant execute on function public.clinic_update_staff(text,uuid,text,text,text) to anon;
grant execute on function public.clinic_set_active(text,uuid,boolean) to anon;
grant execute on function public.clinic_reset_password(text,uuid,text) to anon;
grant execute on function public.clinic_audit_tail(text,integer) to anon;

-- ---------------------------------------------------------------------------
-- 7) بيانات تجريبية
-- ---------------------------------------------------------------------------
-- ملاحظة أمنية: مفيش أي كلمة سر مكتوبة هنا. الحسابات بتتعمل من غير باسورد،
-- والمدير بيدي لكل واحد باسورد من شاشة «الفريق» (clinic_create_staff / clinic_reset_password)،
-- والموظف مطالب يغيّرها أول دخول (must_change_password = true).
insert into public.staff (code, full_name, role, job_title, active, password_hash, must_change_password)
values
  ('1001','مدير تجريبي','manager','مدير',true,null,true),
  ('1002','دكتور تجريبي','doctor','طبيب',true,null,true),
  ('1003','تمريض تجريبي','nurse','تمريض',true,null,true),
  ('9001','د. أحمد سعيد','manager','المدير العلاجي',false,null,true),
  ('9002','أ. مصطفى مليجي','manager','المدير الإداري',false,null,true)
on conflict (code_norm) do nothing;

commit;

-- نخلي PostgREST يشوف الدوال الجديدة
notify pgrst, 'reload schema';
