-- Обновление админ-кабинета: аккаунты пользователей (почта, ID), сброс пароля. Повторный запуск безопасен.
-- Вставьте целиком в Supabase → SQL Editor → New query → Run.

-- Все пользователи расширения: установка + почта аккаунта (если привязан)
create or replace function public.admin_list_users() returns jsonb
language plpgsql stable security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.last_seen desc) from (
      select i.id, i.forum_name, i.forum_url, i.version, i.partners, i.created_at, i.last_seen, i.status, i.block_reason,
             i.plan, i.paid_until, i.note, i.runs_total, i.ok_total, i.bad_total,
             i.user_id, u.email as account_email
      from public.installs i left join auth.users u on u.id = i.user_id
    ) x), '[]'::jsonb);
end $$;

-- Все аккаунты (зарегистрированные по почте), с числом привязанных установок
create or replace function public.admin_list_accounts() returns jsonb
language plpgsql stable security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.created_at desc) from (
      select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
             (select count(*) from public.installs i where i.user_id = u.id) as installs
      from auth.users u
    ) x), '[]'::jsonb);
end $$;

-- Новый пароль аккаунта (задаёт администратор). Все текущие входы этого аккаунта завершаются.
create or replace function public.admin_set_password(p_user uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if coalesce(length(p_password), 0) < 8 then raise exception 'password_too_short'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
    where id = p_user;
  if not found then raise exception 'user_not_found'; end if;
  delete from auth.sessions where user_id = p_user;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.admin_list_users() from public, anon;
revoke all on function public.admin_list_accounts() from public, anon;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_list_accounts() to authenticated;
grant execute on function public.admin_set_password(uuid, text) to authenticated;
