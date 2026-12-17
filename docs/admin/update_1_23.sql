-- Обратная связь (чат с разработчиком) для зарегистрированных пользователей. Повторный запуск безопасен.
-- Вставьте целиком в Supabase → SQL Editor → New query → Run.

-- ---------- хранилище скриншотов (закрытый доступ: видят только владелец файла и администратор)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feedback', 'feedback', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

drop policy if exists fb_insert_own on storage.objects;
create policy fb_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'feedback' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists fb_insert_admin on storage.objects;
create policy fb_insert_admin on storage.objects for insert to authenticated
  with check (bucket_id = 'feedback' and public.is_admin());
drop policy if exists fb_select_own on storage.objects;
create policy fb_select_own on storage.objects for select to authenticated
  using (bucket_id = 'feedback' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ---------- диалоги и сообщения
create table if not exists public.fb_threads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null default 'Вопрос',
  status      text not null default 'open' check (status in ('open', 'resolved')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  user_unread boolean not null default false,   -- админ ответил, пользователь ещё не открыл
  admin_unread boolean not null default true    -- пользователь написал, админ ещё не открыл
);
create index if not exists fb_threads_user on public.fb_threads (user_id, updated_at desc);

create table if not exists public.fb_messages (
  id          bigserial primary key,
  thread_id   uuid not null references public.fb_threads(id) on delete cascade,
  author      text not null check (author in ('user', 'admin')),
  body        text not null default '',
  image_path  text,
  created_at  timestamptz not null default now()
);
create index if not exists fb_messages_thread on public.fb_messages (thread_id, id);

alter table public.fb_threads  enable row level security;
alter table public.fb_messages enable row level security;
revoke all on public.fb_threads, public.fb_messages from anon, authenticated;
-- доступ к данным только через функции ниже

-- ---------- пользователь: написать (новый диалог или ответ в существующий; решённый диалог открывается снова)
create or replace function public.fb_send(p_thread uuid, p_body text, p_image text) returns uuid
language plpgsql security definer set search_path = public, storage as $$
declare t uuid; me uuid := auth.uid(); b text := btrim(coalesce(p_body, ''));
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if b = '' and p_image is null then raise exception 'empty_message'; end if;
  if length(b) > 4000 then raise exception 'too_long'; end if;
  if p_image is not null and split_part(p_image, '/', 1) <> me::text then raise exception 'bad_image'; end if;
  if p_thread is null then
    insert into public.fb_threads (user_id, title) values (me, left(coalesce(nullif(b, ''), 'Скриншот'), 80)) returning id into t;
  else
    select id into t from public.fb_threads where id = p_thread and user_id = me;
    if t is null then raise exception 'not_found'; end if;
  end if;
  insert into public.fb_messages (thread_id, author, body, image_path) values (t, 'user', b, p_image);
  update public.fb_threads set status = 'open', updated_at = now(), admin_unread = true where id = t;
  return t;
end $$;

-- пользователь: список своих диалогов
create or replace function public.fb_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status,
           'updated_at', t.updated_at, 'user_unread', t.user_unread) order by t.updated_at desc)
           from public.fb_threads t where t.user_id = auth.uid()), '[]'::jsonb);
end $$;

-- пользователь: открыть свой диалог (сообщения); отмечает ответы администратора прочитанными
create or replace function public.fb_thread(p_thread uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); th public.fb_threads;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into th from public.fb_threads where id = p_thread and user_id = me;
  if th.id is null then raise exception 'not_found'; end if;
  update public.fb_threads set user_unread = false where id = p_thread;
  return jsonb_build_object(
    'id', th.id, 'title', th.title, 'status', th.status,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'body', m.body,
                  'image_path', m.image_path, 'created_at', m.created_at) order by m.id)
                  from public.fb_messages m where m.thread_id = p_thread), '[]'::jsonb));
end $$;

-- ---------- администратор
create or replace function public.admin_fb_list() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(x order by x.status_rank, x.updated_at desc) from (
      select t.id, t.title, t.status, t.updated_at, t.admin_unread, t.user_id, u.email,
             case when t.status = 'open' then 0 else 1 end as status_rank,
             (select count(*) from public.fb_messages m where m.thread_id = t.id) as messages
      from public.fb_threads t left join auth.users u on u.id = t.user_id
    ) x (id, title, status, updated_at, admin_unread, user_id, email, status_rank, messages)), '[]'::jsonb);
end $$;

create or replace function public.admin_fb_thread(p_thread uuid) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare th public.fb_threads; em text;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  select * into th from public.fb_threads where id = p_thread;
  if th.id is null then raise exception 'not_found'; end if;
  select email into em from auth.users where id = th.user_id;
  update public.fb_threads set admin_unread = false where id = p_thread;
  return jsonb_build_object(
    'id', th.id, 'title', th.title, 'status', th.status, 'email', em, 'user_id', th.user_id,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'body', m.body,
                  'image_path', m.image_path, 'created_at', m.created_at) order by m.id)
                  from public.fb_messages m where m.thread_id = p_thread), '[]'::jsonb));
end $$;

create or replace function public.admin_fb_reply(p_thread uuid, p_body text, p_image text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b text := btrim(coalesce(p_body, ''));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if b = '' and p_image is null then raise exception 'empty_message'; end if;
  if not exists (select 1 from public.fb_threads where id = p_thread) then raise exception 'not_found'; end if;
  insert into public.fb_messages (thread_id, author, body, image_path) values (p_thread, 'admin', b, p_image);
  update public.fb_threads set user_unread = true, updated_at = now() where id = p_thread;
  return jsonb_build_object('ok', true);
end $$;

-- статус меняет только администратор: «решено» / «в работе». Диалог не исчезает, пока вы его не закроете.
create or replace function public.admin_fb_status(p_thread uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if p_status not in ('open', 'resolved') then raise exception 'bad_status'; end if;
  update public.fb_threads set status = p_status, updated_at = now() where id = p_thread;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- права на вызов
revoke all on function public.fb_send(uuid, text, text) from public, anon;
revoke all on function public.fb_list() from public, anon;
revoke all on function public.fb_thread(uuid) from public, anon;
revoke all on function public.admin_fb_list() from public, anon;
revoke all on function public.admin_fb_thread(uuid) from public, anon;
revoke all on function public.admin_fb_reply(uuid, text, text) from public, anon;
revoke all on function public.admin_fb_status(uuid, text) from public, anon;
grant execute on function public.fb_send(uuid, text, text) to authenticated;
grant execute on function public.fb_list() to authenticated;
grant execute on function public.fb_thread(uuid) to authenticated;
grant execute on function public.admin_fb_list() to authenticated;
grant execute on function public.admin_fb_thread(uuid) to authenticated;
grant execute on function public.admin_fb_reply(uuid, text, text) to authenticated;
grant execute on function public.admin_fb_status(uuid, text) to authenticated;
