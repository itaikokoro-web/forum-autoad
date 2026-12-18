-- Обновление до 1.28.0: общая карта рекламных тем и разведка новых форумов.
-- Выполнить один раз в Supabase → SQL Editor. Повторный запуск ничего не ломает.

-- ---------- карта рекламных тем: что нашли все установки
-- thread — последняя рабочая рекламная тема (по ней был удачный обмен или проба).
-- Плохие отметки (нет PR-входа, нет темы и т. п.) копятся по установкам в topic_map_bad; форум считается
-- «без рекламы» по общей карте, когда это подтвердили 2 разные установки после последнего удачного обмена.
create table if not exists public.topic_map (
  host text primary key,
  thread text,
  title text,
  ok_count int not null default 0,
  last_ok timestamptz,
  pinned_thread text,          -- тема, закреплённая в кабинете (важнее найденной)
  pinned_status text,          -- 'ok' — снять плохую отметку; 'no_pr' / 'no_thread' — пометить вручную
  note text,
  updated_at timestamptz not null default now()
);
create table if not exists public.topic_map_bad (
  host text not null,
  install_id uuid not null,
  code text not null,
  label text,
  ts timestamptz not null default now(),
  primary key (host, install_id)
);

-- ---------- разведка: форумы, найденные в рекламных темах хабов
create table if not exists public.forum_suggest (
  host text primary key,
  url text,
  name text,
  daily int,                   -- «посетили за сутки» на главной (null — счётчик скрыт или не MyBB)
  online int,
  mentions int not null default 1,
  seen_in text,
  first_seen timestamptz not null default now(),
  last_check timestamptz not null default now(),
  status text not null default 'new'   -- new / added / rejected
);

alter table public.topic_map enable row level security;
alter table public.topic_map_bad enable row level security;
alter table public.forum_suggest enable row level security;
do $$ declare t text; begin
  foreach t in array array['topic_map', 'topic_map_bad', 'forum_suggest'] loop
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;
revoke all on public.topic_map, public.topic_map_bad, public.forum_suggest from anon;
grant select, insert, update, delete on public.topic_map, public.topic_map_bad, public.forum_suggest to authenticated;

-- Отчёт расширения после прогона: [{host, ok:true, thread, title}] или [{host, ok:false, code, label}]
create or replace function public.ext_topics_report(p_id uuid, p_secret text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs; it jsonb; h text;
begin
  r := public.ext_auth(p_id, p_secret);
  for it in select x from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality as t(x, n) where n <= 300 loop
    h := lower(left(coalesce(it ->> 'host', ''), 200));
    if h = '' then continue; end if;
    if coalesce((it ->> 'ok')::boolean, false) then
      insert into public.topic_map as m (host, thread, title, ok_count, last_ok, updated_at)
        values (h, left(it ->> 'thread', 400), left(it ->> 'title', 200), 1, now(), now())
      on conflict (host) do update set thread = coalesce(excluded.thread, m.thread), title = coalesce(excluded.title, m.title),
        ok_count = m.ok_count + 1, last_ok = now(), updated_at = now();
      delete from public.topic_map_bad where host = h;
    elsif coalesce(it ->> 'code', '') in ('no_pr', 'no_thread', 'hidden', 'unsupported') then
      insert into public.topic_map_bad (host, install_id, code, label, ts)
        values (h, p_id, it ->> 'code', left(it ->> 'label', 200), now())
      on conflict (host, install_id) do update set code = excluded.code, label = excluded.label, ts = now();
      insert into public.topic_map (host) values (h) on conflict (host) do nothing;
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- Карта для расширения: {host: {t: тема, s: код «без рекламы» или null, l: причина, n: сколько установок подтвердили}}
create or replace function public.ext_topics_get(p_id uuid, p_secret text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs;
begin
  r := public.ext_auth(p_id, p_secret);
  return coalesce((select jsonb_object_agg(m.host, jsonb_strip_nulls(jsonb_build_object(
      't', coalesce(m.pinned_thread, case when m.last_ok > now() - interval '45 days' then m.thread end),
      's', case when m.pinned_status = 'ok' then null
                when m.pinned_status in ('no_pr', 'no_thread') then m.pinned_status
                when b.n >= 2 then b.code end,
      'l', case when m.pinned_status in ('no_pr', 'no_thread') then coalesce(m.note, 'отмечено в кабинете')
                when coalesce(m.pinned_status, '') <> 'ok' and b.n >= 2 then b.label end,
      'n', case when coalesce(m.pinned_status, '') <> 'ok' and b.n >= 2 then b.n end)))
    from public.topic_map m
    left join lateral (
      select count(*)::int as n, mode() within group (order by x.code) as code, max(x.label) as label
      from public.topic_map_bad x where x.host = m.host and (m.last_ok is null or x.ts > m.last_ok)
    ) b on true), '{}'::jsonb);
end $$;

-- Разведка: можно ли этой установке (список ID в settings.scout_installs) и что уже проверено за 30 дней
create or replace function public.ext_scout_seen(p_id uuid, p_secret text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs;
begin
  r := public.ext_auth(p_id, p_secret);
  if not coalesce((select value from public.settings where key = 'scout_installs'), '[]'::jsonb) ? p_id::text then raise exception 'not_scout'; end if;
  return coalesce((select jsonb_agg(host) from public.forum_suggest where status <> 'new' or last_check > now() - interval '30 days'), '[]'::jsonb);
end $$;

create or replace function public.ext_scout_report(p_id uuid, p_secret text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs; it jsonb;
begin
  r := public.ext_auth(p_id, p_secret);
  if not coalesce((select value from public.settings where key = 'scout_installs'), '[]'::jsonb) ? p_id::text then raise exception 'not_scout'; end if;
  for it in select x from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality as t(x, n) where n <= 200 loop
    insert into public.forum_suggest as s (host, url, name, daily, online, mentions, seen_in, last_check)
      values (lower(left(it ->> 'host', 200)), left(it ->> 'url', 300), left(it ->> 'name', 200), (it ->> 'daily')::int, (it ->> 'online')::int,
              greatest(1, coalesce((it ->> 'mentions')::int, 1)), left(it ->> 'seen_in', 300), now())
    on conflict (host) do update set url = excluded.url, name = coalesce(excluded.name, s.name), daily = excluded.daily, online = excluded.online,
      mentions = greatest(s.mentions, excluded.mentions), seen_in = excluded.seen_in, last_check = now();
  end loop;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ext_topics_report(uuid, text, jsonb), public.ext_topics_get(uuid, text),
  public.ext_scout_seen(uuid, text), public.ext_scout_report(uuid, text, jsonb) from public;
grant execute on function public.ext_topics_report(uuid, text, jsonb), public.ext_topics_get(uuid, text),
  public.ext_scout_seen(uuid, text), public.ext_scout_report(uuid, text, jsonb) to anon, authenticated;

insert into public.settings (key, value) values ('scout_installs', '[]'::jsonb) on conflict (key) do nothing;
