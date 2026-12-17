-- Обновление до 1.21: вход пользователей (почта + пароль), привязка установки к аккаунту, заголовки объявлений.
-- Вставьте целиком в Supabase → SQL Editor → New query → Run. Повторный запуск безопасен.

-- Установка расширения привязывается к аккаунту пользователя (Supabase Auth)
alter table public.installs add column if not exists user_id uuid references auth.users(id) on delete set null;
create index if not exists installs_user on public.installs (user_id);

-- Заголовок объявления («Что нового?»): короткое название обновления
alter table public.announcements add column if not exists title text;

-- Привязка установки к аккаунту. Вызывается пользователем, который вошёл (есть auth.uid()).
-- Установку можно привязать только к одному аккаунту; если она уже привязана к другому, это ошибка.
create or replace function public.ext_link(p_id uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs; me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  r := public.ext_auth(p_id, p_secret);
  if r.user_id is not null and r.user_id <> me then raise exception 'already_linked'; end if;
  update public.installs set user_id = me, last_seen = now() where id = p_id;
  return jsonb_build_object('linked', true);
end $$;
revoke all on function public.ext_link(uuid, text) from public, anon;
grant execute on function public.ext_link(uuid, text) to authenticated;

-- Отметка «на связи»: теперь также сообщает, привязана ли установка к аккаунту, и отдаёт заголовки объявлений.
create or replace function public.ext_ping(p_id uuid, p_secret text, p_version text, p_forum_name text, p_forum_url text, p_partners int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs;
begin
  r := public.ext_auth(p_id, p_secret);
  update public.installs set
    version = left(p_version, 20), forum_name = left(p_forum_name, 200), forum_url = left(p_forum_url, 300),
    partners = p_partners, last_seen = now()
  where id = p_id returning * into r;
  return jsonb_build_object(
    'status', r.status, 'block_reason', r.block_reason, 'plan', r.plan, 'paid_until', r.paid_until,
    'linked', r.user_id is not null,
    'announcements', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'text', a.text, 'level', a.level, 'ts', a.created_at) order by a.id desc)
       from (select * from public.announcements a where a.active and (a.target = 'all' or a.target = p_id::text or a.target = 'plan:' || r.plan)
             order by a.id desc limit 50) a), '[]'::jsonb),
    'settings', coalesce((select jsonb_object_agg(s.key, s.value) from public.settings s), '{}'::jsonb));
end $$;
grant execute on function public.ext_ping(uuid, text, text, text, text, int) to anon, authenticated;
