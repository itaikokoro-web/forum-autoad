-- Обновление до 1.31: полный учёт обменов (кнопка, расписание, одиночные) и новая статистика кабинета.
-- Выполнить один раз в Supabase → SQL Editor. Повторный запуск ничего не ломает, данные не удаляются.
-- Что приходит от расширения: адрес форума-партнёра, получилось или нет, причина неудачи, время, версия.
-- Тексты реклам, логины и пароли НЕ передаются.

-- ---------- каждый обмен отдельной строкой
create table if not exists public.exchange_log (
  id         bigserial primary key,
  install_id uuid not null references public.installs(id) on delete cascade,
  eid        text not null,                       -- номер обмена от расширения: повторная отправка не задваивает
  ts         timestamptz not null default now(),
  host       text not null,
  ok         boolean not null,
  code       text,
  label      text,
  src        text not null default 'manual' check (src in ('manual', 'auto', 'one')),  -- кнопка / расписание / одиночный
  ms         int,
  version    text,
  unique (install_id, eid)
);
create index if not exists exchange_log_ts on public.exchange_log (ts desc);

-- ---------- в какие дни установка была на связи (для «вернулись» и «потеряли»)
create table if not exists public.install_days (
  install_id uuid not null references public.installs(id) on delete cascade,
  day        date not null,
  primary key (install_id, day)
);

alter table public.exchange_log enable row level security;
alter table public.install_days enable row level security;
revoke all on public.exchange_log, public.install_days from anon, authenticated;   -- только через функции ниже

create or replace function public.trg_install_day() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.install_days (install_id, day) values (new.id, (now() at time zone 'Europe/Moscow')::date) on conflict do nothing;
  return null;
end $$;
revoke all on function public.trg_install_day() from public, anon, authenticated;
create or replace trigger install_day after insert or update of last_seen on public.installs
  for each row execute function public.trg_install_day();

-- прошлое: дни, о которых уже известно
insert into public.install_days (install_id, day)
  select id, (created_at at time zone 'Europe/Moscow')::date from public.installs
  union select id, (last_seen at time zone 'Europe/Moscow')::date from public.installs
  union select install_id, (ts at time zone 'Europe/Moscow')::date from public.runs
on conflict do nothing;

-- ---------- расширение присылает обмены пачкой
create or replace function public.ext_exchanges(p_id uuid, p_secret text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_n int; v_ok int; v_bad int;
begin
  perform public.ext_auth(p_id, p_secret);
  with src as (
    select f from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality as x(f, pos) where pos <= 200
  ), ins as (
    insert into public.exchange_log (install_id, eid, ts, host, ok, code, label, src, ms, version)
    select p_id, left(f ->> 'eid', 40),
      case when f ->> 'ts' ~ '^\d{12,14}$' then least(now(), greatest(now() - interval '30 days', to_timestamp((f ->> 'ts')::numeric / 1000))) else now() end,
      left(lower(f ->> 'host'), 200), coalesce(f ->> 'ok', '') = 'true', left(f ->> 'code', 40), left(f ->> 'label', 200),
      case when f ->> 'src' in ('auto', 'one') then f ->> 'src' else 'manual' end,
      case when f ->> 'ms' ~ '^\d{1,8}$' then (f ->> 'ms')::int end, left(f ->> 'v', 20)
    from src where coalesce(f ->> 'eid', '') <> '' and coalesce(f ->> 'host', '') <> ''
    on conflict (install_id, eid) do nothing
    returning ok, exchange_log.src
  )
  -- прогоны кнопкой уже посчитаны в ext_report, поэтому к итогам прибавляем только расписание и одиночные
  select count(*), count(*) filter (where ins.ok and ins.src <> 'manual'), count(*) filter (where not ins.ok and ins.src <> 'manual')
    into v_n, v_ok, v_bad from ins;
  update public.installs set ok_total = ok_total + v_ok, bad_total = bad_total + v_bad, last_seen = now() where id = p_id;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $$;

-- ---------- «Ворон в цифрах»: только общие суммы, без имён и адресов
create or replace function public.ext_numbers(p_id uuid, p_secret text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ext_auth(p_id, p_secret);
  return jsonb_build_object(
    'total', (select coalesce(sum(ok_total), 0) from public.installs),
    'week', (select coalesce(sum(ok), 0) from public.runs where not dry and ts > now() - interval '7 days')
          + (select count(*) from public.exchange_log where ok and src <> 'manual' and ts > now() - interval '7 days'),
    'forums', (select count(*) from public.topic_map where last_ok is not null));
end $$;

-- ---------- вся статистика кабинета одним запросом
create or replace function public.admin_stats(p_days int, p_tz text default 'Europe/Moscow')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d int := least(365, greatest(1, coalesce(p_days, 30))); tz text := 'Europe/Moscow'; since timestamptz; today date; res jsonb;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if exists (select 1 from pg_timezone_names where name = p_tz) then tz := p_tz; end if;
  today := (now() at time zone tz)::date;
  since := (today - (d - 1))::timestamp at time zone tz;

  with e as materialized (   -- прогоны кнопкой (все версии) + расписание и одиночные (с 1.31)
    select install_id, ts, ok, bad, ms, false as auto from public.runs where not dry and ts >= since
    union all
    select install_id, ts, ok::int, (not ok)::int, ms, true from public.exchange_log where src <> 'manual' and ts >= since
  ), byday as (
    select (ts at time zone tz)::date as day, sum(ok) as ok, sum(bad) as bad from e group by 1
  ), fails as (
    select install_id, host, code, label from public.failures where ts >= since
    union all
    select install_id, host, code, label from public.exchange_log where src <> 'manual' and not ok and ts >= since
  ), x as materialized (
    select * from public.exchange_log where ts >= since
  ), fr as (
    select distinct on (host) host, label from (select host, coalesce(label, code) as label, count(*) as n from x where not ok group by 1, 2) q order by host, n desc
  ), i as materialized (
    select id, forum_name, forum_url, version, created_at, last_seen, ok_total, user_id is not null as mail, coalesce(partners, 0) > 0 as parts, ok_total > 0 as done from public.installs
  )
  select jsonb_build_object(
    'since', since, 'log_from', (select min(ts) from public.exchange_log),
    'tiles', (select jsonb_build_object('ok', coalesce(sum(ok), 0), 'bad', coalesce(sum(bad), 0), 'auto_ok', coalesce(sum(ok) filter (where auto), 0),
        'ms', coalesce(sum(ms), 0), 'runs', count(*) filter (where not auto),
        'dry', (select count(*) from public.runs where dry and ts >= since),
        'users', (select count(distinct install_id) from public.install_days where day > today - d)) from e),
    'days', (select jsonb_agg(jsonb_build_object('d', g::date, 'ok', coalesce(b.ok, 0), 'bad', coalesce(b.bad, 0)) order by g)
        from generate_series(today - (d - 1), today, interval '1 day') g left join byday b on b.day = g::date),
    'hosts', coalesce((select jsonb_agg(to_jsonb(h)) from (
        select x.host, count(*) filter (where ok) as ok, count(*) filter (where not ok) as bad, count(distinct install_id) as users,
               max(ts) filter (where ok) as last_ok, max(fr.label) as why
        from x left join fr on fr.host = x.host group by x.host order by count(*) desc, x.host limit 500) h), '[]'::jsonb),
    'fails', coalesce((select jsonb_agg(to_jsonb(f)) from (
        select host, max(code) as code, coalesce(label, code) as label, count(*) as n, count(distinct install_id) as users
        from fails group by host, coalesce(label, code) order by 5 desc, 4 desc limit 80) f), '[]'::jsonb),
    'life', (select jsonb_build_object('all', count(*), 'd1', count(*) filter (where last_seen > now() - interval '1 day'),
        'd7', count(*) filter (where last_seen > now() - interval '7 days'),
        'quiet', count(*) filter (where last_seen <= now() - interval '7 days' and last_seen > now() - interval '14 days'),
        'lost', count(*) filter (where last_seen <= now() - interval '14 days'),
        'new7', count(*) filter (where created_at > now() - interval '7 days'),
        'back7', (select count(*) from (select install_id, min(day) filter (where day > today - 7) as cur, max(day) filter (where day <= today - 7) as prev
                  from public.install_days group by 1) q where cur is not null and prev is not null and cur - prev > 14)) from i),
    'cohorts', (select jsonb_agg(to_jsonb(c) order by c.week) from (
        select w::date as week, count(i.id) as n, count(*) filter (where mail) as mail, count(*) filter (where parts) as parts, count(*) filter (where done) as done,
               count(*) filter (where last_seen > now() - interval '7 days') as alive
        from generate_series(date_trunc('week', today::timestamp) - interval '7 weeks', date_trunc('week', today::timestamp), interval '1 week') w
        left join i on (i.created_at at time zone tz) >= w and (i.created_at at time zone tz) < w + interval '1 week' group by w) c),
    'versions', coalesce((select jsonb_agg(to_jsonb(v)) from (
        select coalesce(a.version, b.version, '?') as version, coalesce(a.users, 0) as users, coalesce(a.lost, 0) as lost, coalesce(b.ok, 0) as ok, coalesce(b.bad, 0) as bad
        from (select version, count(*) filter (where last_seen > now() - interval '7 days') as users, count(*) filter (where last_seen <= now() - interval '14 days') as lost from i group by 1) a
        full join (select version, count(*) filter (where ok) as ok, count(*) filter (where not ok) as bad from x group by 1) b on b.version = a.version
        order by string_to_array(nullif(regexp_replace(coalesce(a.version, b.version, ''), '[^0-9.]', '', 'g'), ''), '.')::int[] desc nulls last limit 20) v), '[]'::jsonb),
    'sleepers', coalesce((select jsonb_agg(to_jsonb(s)) from (
        select id, forum_name, forum_url, version, last_seen, ok_total from i
        where last_seen <= now() - interval '7 days' and last_seen > now() - interval '45 days' and ok_total > 0 order by last_seen desc limit 50) s), '[]'::jsonb)
  ) into res;
  return res;
end $$;

revoke all on function public.ext_exchanges(uuid, text, jsonb) from public;
revoke all on function public.ext_numbers(uuid, text) from public;
revoke all on function public.admin_stats(int, text) from public, anon;
grant execute on function public.ext_exchanges(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.ext_numbers(uuid, text) to anon, authenticated;
grant execute on function public.admin_stats(int, text) to authenticated;
