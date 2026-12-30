-- ============================================================================
-- login_throttle — نسخة مطابقة للإنتاج (مأخوذة من pg_get_functiondef)
-- المشروع: forsa-clinic (qmfiptfvzcscxuxebssg) · تاريخ السحب: 2026-12-30
--
-- الغرض: db/step1_fix1.sql فيه النسخة القديمة من دوال الحد من محاولات الدخول.
-- الإنتاج اتطوّر بعد كده:
--   * _client_ip بيجرّب cf-connecting-ip الأول، وبيرجع لـ x-forwarded-for،
--     وبياخد آخر IP في السلسلة (مش أولها) عشان الهيدر مايتزوّرش.
--   * _note_login_failure بيسجل الفشل في login_throttle (لكل IP) وفي login_flood
--     (عدّاد عام بالدقيقة).
--   * _ip_blocked بيرفض لو الـ IP عدّى 30 فشل في 15 دقيقة، أو لو إجمالي الفشل
--     في آخر 5 دقايق عدّى 120 (حماية من التوزيع على IPs كتير).
--
-- الملف ده توثيق ومطابقة بس: منسوخ من الإنتاج، ومفيش أي تغيير على السيرفر.
-- ============================================================================

CREATE TABLE public.login_flood (bucket timestamp with time zone NOT NULL, fails integer NOT NULL);

CREATE TABLE public.login_throttle (ip text NOT NULL, window_start timestamp with time zone NOT NULL, fails integer NOT NULL);

CREATE OR REPLACE FUNCTION public._bump_ip(p_ip text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ begin insert into public.login_throttle(ip,window_start,fails) values(p_ip,now(),1) on conflict(ip) do update set fails=case when public.login_throttle.window_start<now()-interval '15 minutes' then 1 else public.login_throttle.fails+1 end, window_start=case when public.login_throttle.window_start<now()-interval '15 minutes' then now() else public.login_throttle.window_start end; end $function$;


CREATE OR REPLACE FUNCTION public._clear_login_failures(p_ip text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$;
begin
 delete from public.login_throttle where ip = p_ip;
end $function$;


CREATE OR REPLACE FUNCTION public._client_ip()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
AS $function$ declare h json; v text; begin begin h := nullif(current_setting('request.headers',true),'')::json; exception when others then h := null; end; if h is null then return 'unknown'; end if; v := coalesce(nullif(h->>'cf-connecting-ip',''),''); if v = '' then v := coalesce(h->>'x-forwarded-for',''); end if; v := btrim(regexp_replace(v,'^.*,','')); if v = '' then return 'unknown'; end if; return v; end $function$;


CREATE OR REPLACE FUNCTION public._ip_blocked(p_ip text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ declare v integer; begin select fails into v from public.login_throttle where ip=p_ip and window_start>now()-interval '15 minutes'; if coalesce(v,0)>=30 then return true; end if; return coalesce((select sum(fails) from public.login_flood where bucket>now()-interval '5 minutes'),0)>=120; end $function$;


CREATE OR REPLACE FUNCTION public._note_login_failure(p_ip text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ begin perform public._bump_ip(p_ip); insert into public.login_flood(bucket,fails) values(date_trunc('minute',now()),1) on conflict(bucket) do update set fails=public.login_flood.fails+1; delete from public.login_flood where bucket<now()-interval '2 hours'; end $function$;


CREATE OR REPLACE FUNCTION public.clinic_login(p_code text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$;
declare
 v_staff public.staff;
 v_code text := public._norm_code(p_code);
 v_token text;
 v_exp timestamptz := now() + interval '6 hours';
 v_ip text := public._client_ip();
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
end $function$;
