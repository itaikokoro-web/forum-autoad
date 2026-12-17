-- Админ-кабинет «Автореклама для форумов»: таблицы и функции Supabase.
-- Вставьте целиком в Supabase → SQL Editor → New query → Run. Повторный запуск безопасен.
-- В расширение передаются только: случайный ID установки, название и адрес «Нашего форума», версия,
-- число партнёров и итоги прогонов. Логины и пароли НЕ передаются.

create extension if not exists pgcrypto with schema extensions;

-- Кто может входить в кабинет (почта аккаунта Supabase Auth)
create table if not exists public.admins (email text primary key);

-- Установки расширения (пользователи)
create table if not exists public.installs (
  id          uuid primary key,
  secret_hash text not null,
  forum_name  text,
  forum_url   text,
  version     text,
  partners    int,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  status      text not null default 'active' check (status in ('active', 'blocked')),
  block_reason text,
  plan        text not null default 'free',
  paid_until  timestamptz,
  note        text,
  runs_total  int not null default 0,
  ok_total    int not null default 0,
  bad_total   int not null default 0
);

-- Прогоны (итоги)
create table if not exists public.runs (
  id         bigserial primary key,
  install_id uuid not null references public.installs(id) on delete cascade,
  ts         timestamptz not null default now(),
  dry        boolean not null default false,
  ok         int not null default 0,
  bad        int not null default 0,
  ms         int,
  partners   int
);
create index if not exists runs_ts on public.runs (ts desc);

-- Неудачи по форумам (из прогонов)
create table if not exists public.failures (
  id         bigserial primary key,
  install_id uuid not null references public.installs(id) on delete cascade,
  ts         timestamptz not null default now(),
  host       text,
  code       text,
  label      text
);
create index if not exists failures_ts on public.failures (ts desc);

-- Объявления: target = 'all' | '<ID установки>' | 'plan:<тариф>'
create table if not exists public.announcements (
  id         bigserial primary key,
  created_at timestamptz not null default now(),
  text       text not null,
  level      text not null default 'info' check (level in ('info', 'warn', 'bad')),
  active     boolean not null default true,
  target     text not null default 'all'
);

-- Общие настройки: catalog_patch (изменения каталога), require_plan (только с подпиской), notice и т. п.
create table if not exists public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.settings (key, value) values
  ('catalog_patch', '{"add": [], "hide": [], "edit": {}}'::jsonb),
  ('require_plan', 'false'::jsonb)
on conflict (key) do nothing;

-- ---------- доступ
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

alter table public.admins        enable row level security;
alter table public.installs      enable row level security;
alter table public.runs          enable row level security;
alter table public.failures      enable row level security;
alter table public.announcements enable row level security;
alter table public.settings      enable row level security;

do $$
declare t text;
begin
  foreach t in array array['installs', 'runs', 'failures', 'announcements', 'settings'] loop
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
  drop policy if exists admin_read on public.admins;
  create policy admin_read on public.admins for select to authenticated using (public.is_admin());
end $$;

revoke all on public.installs, public.runs, public.failures, public.announcements, public.settings, public.admins from anon;

-- ---------- функции для расширения (вызываются с публичным ключом)
-- Проверка ID и секрета установки; при первом обращении установка регистрируется.
create or replace function public.ext_auth(p_id uuid, p_secret text) returns public.installs
language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs;
begin
  if p_id is null or coalesce(length(p_secret), 0) < 16 then raise exception 'bad_id'; end if;
  select * into r from public.installs where id = p_id;
  if not found then
    insert into public.installs (id, secret_hash) values (p_id, extensions.crypt(p_secret, extensions.gen_salt('bf')))
    returning * into r;
  elsif r.secret_hash <> extensions.crypt(p_secret, r.secret_hash) then
    raise exception 'bad_secret';
  end if;
  return r;
end $$;
revoke all on function public.ext_auth(uuid, text) from public, anon, authenticated;

-- Отметка «я на связи»: обновляет данные установки, возвращает статус, тариф, объявления и настройки.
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
    'announcements', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'text', a.text, 'level', a.level, 'ts', a.created_at) order by a.id desc)
       from public.announcements a where a.active and (a.target = 'all' or a.target = p_id::text or a.target = 'plan:' || r.plan)), '[]'::jsonb),
    'settings', coalesce((select jsonb_object_agg(s.key, s.value) from public.settings s), '{}'::jsonb));
end $$;

-- Итоги прогона и его неудачи
create or replace function public.ext_report(p_id uuid, p_secret text, p_dry boolean, p_ok int, p_bad int, p_ms int, p_partners int, p_failures jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs;
begin
  r := public.ext_auth(p_id, p_secret);
  insert into public.runs (install_id, dry, ok, bad, ms, partners) values (p_id, coalesce(p_dry, false), greatest(0, coalesce(p_ok, 0)), greatest(0, coalesce(p_bad, 0)), p_ms, p_partners);
  update public.installs set runs_total = runs_total + 1,
    ok_total = ok_total + case when p_dry then 0 else greatest(0, coalesce(p_ok, 0)) end,
    bad_total = bad_total + case when p_dry then 0 else greatest(0, coalesce(p_bad, 0)) end,
    last_seen = now()
  where id = p_id;
  insert into public.failures (install_id, host, code, label)
    select p_id, left(f ->> 'host', 200), left(f ->> 'code', 40), left(f ->> 'label', 200)
    from jsonb_array_elements(case when jsonb_typeof(p_failures) = 'array' then p_failures else '[]'::jsonb end) with ordinality as x(f, n)
    where n <= 300;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.ext_ping(uuid, text, text, text, text, int) to anon, authenticated;
grant execute on function public.ext_report(uuid, text, boolean, int, int, int, int, jsonb) to anon, authenticated;
grant select, insert, update, delete on public.installs, public.runs, public.failures, public.announcements, public.settings to authenticated;
grant select on public.admins to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Администратор кабинета: впишите свою почту (ту же, что у пользователя в Authentication → Users)
-- insert into public.admins (email) values ('ваша@почта.ru') on conflict do nothing;

-- ---------- обновление 1.21 (вход пользователей, привязка к аккаунту, заголовки объявлений)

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

-- ---------- обновление 1.22 (аккаунты, сброс пароля из админки)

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
