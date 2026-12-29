-- ============================================================================
-- إصلاح 1 بعد المراجعة الأولى:
--  * كان في عيب: لما الدخول يفشل، الدالة كانت بترمي exception، والـtransaction
--    بيرجع للوراء، فمحاولات الفشل وقفل الحساب والسجل كانوا بيضيعوا.
--    الحل: الدخول بيرجّع نتيجة {ok:false,error} بدل ما يرمي exception.
--  * إضافة حد أقصى لمحاولات الفشل من نفس الـIP (حماية من التجربة على حسابات كتير).
-- ============================================================================
begin;

create table if not exists public.login_throttle (
  ip           text primary key,
  window_start timestamptz not null default now(),
  fails        integer not null default 0
);
alter table public.login_throttle enable row level security;
revoke all on public.login_throttle from anon, authenticated;

create or replace function public._client_ip()
returns text language plpgsql stable as $$
declare v text;
begin
  begin
    v := current_setting('request.headers', true)::json ->> 'x-forwarded-for';
  exception when others then v := null;
  end;
  if v is null or v = '' then return 'unknown'; end if;
  return btrim(split_part(v, ',', 1));
end $$;

create or replace function public._note_login_failure(p_ip text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.login_throttle(ip, window_start, fails)
  values (p_ip, now(), 1)
  on conflict (ip) do update
     set fails = case when public.login_throttle.window_start < now() - interval '15 minutes'
                      then 1 else public.login_throttle.fails + 1 end,
         window_start = case when public.login_throttle.window_start < now() - interval '15 minutes'
                             then now() else public.login_throttle.window_start end;
end $$;

create or replace function public._clear_login_failures(p_ip text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.login_throttle where ip = p_ip;
end $$;

create or replace function public._ip_blocked(p_ip text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v integer;
begin
  select fails into v from public.login_throttle
   where ip = p_ip and window_start > now() - interval '15 minutes';
  return coalesce(v, 0) >= 30;
end $$;

create or replace function public.clinic_login(p_code text, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_staff public.staff;
  v_code  text := public._norm_code(p_code);
  v_token text;
  v_exp   timestamptz := now() + interval '12 hours';
  v_ip    text := public._client_ip();
  c_dummy constant text := '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
begin
  if public._ip_blocked(v_ip) then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY_ATTEMPTS');
  end if;

  if v_code = '' or coalesce(p_password,'') = '' then
    perform public._note_login_failure(v_ip);
    return jsonb_build_object('ok', false, 'error', 'BAD_CREDENTIALS');
  end if;

  select * into v_staff from public.staff where code_norm = v_code;

  if not found then
    perform extensions.crypt(coalesce(p_password,'x'), c_dummy);
    perform public._note_login_failure(v_ip);
    insert into public.audit_log(actor_code, action, details)
      values (left(v_code,32), 'login_failed', jsonb_build_object('reason','unknown_code'));
    return jsonb_build_object('ok', false, 'error', 'BAD_CREDENTIALS');
  end if;

  if v_staff.locked_until is not null and v_staff.locked_until > now() then
    insert into public.audit_log(actor_id, actor_code, action)
      values (v_staff.id, v_staff.code, 'login_locked');
    return jsonb_build_object('ok', false, 'error', 'LOCKED',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_staff.locked_until - now())))::integer));
  end if;

  if v_staff.password_hash is null then
    perform public._note_login_failure(v_ip);
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'login_failed', jsonb_build_object('reason','no_password'));
    return jsonb_build_object('ok', false, 'error', 'BAD_CREDENTIALS');
  end if;

  if extensions.crypt(coalesce(p_password,'x'), v_staff.password_hash) <> v_staff.password_hash then
    update public.staff
       set failed_attempts = failed_attempts + 1,
           locked_until = case when failed_attempts + 1 >= 5
                               then now() + interval '10 minutes' else locked_until end,
           updated_at = now()
     where id = v_staff.id
     returning * into v_staff;

    perform public._note_login_failure(v_ip);
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'login_failed',
              jsonb_build_object('reason','bad_password','attempts', v_staff.failed_attempts));

    if v_staff.locked_until is not null and v_staff.locked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'LOCKED', 'retry_after_seconds', 600);
    end if;
    return jsonb_build_object('ok', false, 'error', 'BAD_CREDENTIALS');
  end if;

  if not v_staff.active then
    perform public._note_login_failure(v_ip);
    insert into public.audit_log(actor_id, actor_code, action, details)
      values (v_staff.id, v_staff.code, 'login_failed', jsonb_build_object('reason','disabled'));
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_DISABLED');
  end if;

  update public.staff
     set failed_attempts = 0, locked_until = null, last_login_at = now(), updated_at = now()
   where id = v_staff.id
   returning * into v_staff;

  perform public._clear_login_failures(v_ip);

  v_token := encode(extensions.gen_random_bytes(32),'hex');
  insert into public.sessions(token_hash, staff_id, expires_at)
    values (encode(extensions.digest(v_token,'sha256'),'hex'), v_staff.id, v_exp);
  delete from public.sessions where expires_at < now() - interval '7 days';

  insert into public.audit_log(actor_id, actor_code, action)
    values (v_staff.id, v_staff.code, 'login_ok');

  return jsonb_build_object(
    'ok', true,
    'token', v_token,
    'expires_at', v_exp,
    'staff', public._staff_json(v_staff)
  );
end $$;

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
    return jsonb_build_object('ok', false, 'error', 'BAD_OLD_PASSWORD');
  end if;

  begin
    perform public._check_password(p_new_password, v_staff.code);
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'WEAK_PASSWORD');
  end;

  update public.staff
     set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf',10)),
         must_change_password = false, updated_at = now()
   where id = v_staff.id;

  update public.sessions set revoked = true
   where staff_id = v_staff.id
     and token_hash <> encode(extensions.digest(p_token,'sha256'),'hex');

  insert into public.audit_log(actor_id, actor_code, action)
    values (v_staff.id, v_staff.code, 'password_changed');

  return jsonb_build_object('ok', true);
end $$;

-- صلاحيات الدوال الجديدة/المعدلة
revoke all on function public._client_ip() from public, anon, authenticated;
revoke all on function public._note_login_failure(text) from public, anon, authenticated;
revoke all on function public._clear_login_failures(text) from public, anon, authenticated;
revoke all on function public._ip_blocked(text) from public, anon, authenticated;

revoke all on function public.clinic_login(text,text) from public, anon, authenticated;
revoke all on function public.clinic_change_password(text,text,text) from public, anon, authenticated;
grant execute on function public.clinic_login(text,text) to anon;
grant execute on function public.clinic_change_password(text,text,text) to anon;

commit;
notify pgrst, 'reload schema';
