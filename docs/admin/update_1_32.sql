-- Обновление до 1.32: журнал запусков — кто, когда и какую кнопку нажал, и чем это кончилось.
-- Выполнить один раз в Supabase → SQL Editor. Повторный запуск ничего не ломает, данные не удаляются.
-- Тексты реклам, логины и пароли НЕ передаются.

create table if not exists public.press_log (
  id         bigserial primary key,
  install_id uuid not null references public.installs(id) on delete cascade,
  eid        text not null,                  -- номер нажатия от расширения: повторная отправка не задваивает
  rev        int not null default 1,         -- номер обновления записи: старое не затирает новое
  ts         timestamptz not null,           -- когда нажали
  upd        timestamptz not null default now(),   -- последняя весточка о ходе
  action     text not null,                  -- run / one / on / off / stop
  dry        boolean not null default false,
  want       int,                            -- сколько обменов просили
  target     text,                           -- форум, если запускали один обмен
  outcome    text not null default 'started',-- started / done / stopped / nothing / blocked / busy / cancelled / error
  reason     text,
  ok         int,
  bad        int,
  ms         bigint,                         -- сколько шёл запуск
  version    text,
  unique (install_id, eid)
);
create index if not exists press_log_ts on public.press_log (ts desc);
create index if not exists press_log_inst on public.press_log (install_id, ts desc);
alter table public.press_log enable row level security;
revoke all on public.press_log from anon, authenticated;   -- только через функции ниже

create or replace function public.ext_press(p_id uuid, p_secret text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_n int;
begin
  perform public.ext_auth(p_id, p_secret);
  with src as (
    select distinct on (left(f ->> 'eid', 40)) f, left(f ->> 'eid', 40) as eid, case when f ->> 'rev' ~ '^\d{1,6}$' then (f ->> 'rev')::int else 1 end as rev
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality as x(f, pos)
    where pos <= 100 and coalesce(f ->> 'eid', '') <> '' and f ->> 'action' in ('run', 'one', 'on', 'off', 'stop')
    order by left(f ->> 'eid', 40), 3 desc
  ), up as (
    insert into public.press_log as p (install_id, eid, rev, ts, action, dry, want, target, outcome, reason, ok, bad, ms, version)
    select p_id, eid, rev,
      case when f ->> 'ts' ~ '^\d{12,14}$' then least(now(), greatest(now() - interval '30 days', to_timestamp((f ->> 'ts')::numeric / 1000))) else now() end,
      f ->> 'action', coalesce(f ->> 'dry', '') = 'true', case when f ->> 'want' ~ '^\d{1,6}$' then (f ->> 'want')::int end, left(f ->> 'target', 200),
      case when f ->> 'outcome' in ('started', 'done', 'stopped', 'nothing', 'blocked', 'busy', 'cancelled', 'error') then f ->> 'outcome' else 'started' end,
      left(f ->> 'reason', 400), case when f ->> 'ok' ~ '^\d{1,6}$' then (f ->> 'ok')::int end, case when f ->> 'bad' ~ '^\d{1,6}$' then (f ->> 'bad')::int end, case when f ->> 'ms' ~ '^\d{1,10}$' then (f ->> 'ms')::bigint end, left(f ->> 'v', 20)
    from src
    on conflict (install_id, eid) do update set rev = excluded.rev, upd = now(), outcome = excluded.outcome, reason = excluded.reason, ok = excluded.ok, bad = excluded.bad, ms = excluded.ms
      where p.rev < excluded.rev
    returning 1
  ) select count(*) into v_n from up;
  update public.installs set last_seen = now() where id = p_id;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $$;

-- Лента запусков для кабинета. До 1.32 нажатия не записывались, поэтому прошлое берём из законченных прогонов (outcome = 'old').
create or replace function public.admin_presses(p_days int default 30, p_install uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => least(365, greatest(1, coalesce(p_days, 30))));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.ts desc) from (
    select x.*, i.forum_name, i.forum_url, u.email from (
      select install_id, ts, upd, action, dry, want, target, outcome, reason, ok, bad, ms, version from public.press_log where ts >= since
      union all
      select r.install_id, r.ts - make_interval(secs => coalesce(r.ms, 0) / 1000.0), r.ts, 'run', r.dry, null, null, 'old', null, r.ok, r.bad, r.ms, null
      from public.runs r where r.ts >= since and r.ts < coalesce((select min(p.ts) from public.press_log p where p.install_id = r.install_id), 'infinity')
    ) x join public.installs i on i.id = x.install_id left join auth.users u on u.id = i.user_id
    where p_install is null or x.install_id = p_install
    order by x.ts desc limit 1000) r), '[]'::jsonb);
end $$;

-- Последний запуск и число запусков за 7 дней по каждому пользователю (для списка «Пользователи»)
create or replace function public.admin_press_last()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_object_agg(install_id, jsonb_build_object('last', last, 'n7', n7)) from (
    select install_id, max(ts) as last, count(*) filter (where ts > now() - interval '7 days') as n7 from (
      select install_id, ts from public.press_log where action in ('run', 'one')
      union all
      select r.install_id, r.ts - make_interval(secs => coalesce(r.ms, 0) / 1000.0) from public.runs r
      where r.ts < coalesce((select min(p.ts) from public.press_log p where p.install_id = r.install_id), 'infinity')) a group by 1) q), '{}'::jsonb);
end $$;

revoke all on function public.ext_press(uuid, text, jsonb) from public;
revoke all on function public.admin_presses(int, uuid) from public, anon;
revoke all on function public.admin_press_last() from public, anon;
grant execute on function public.ext_press(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.admin_presses(int, uuid) to authenticated;
grant execute on function public.admin_press_last() to authenticated;

-- =====================================================================
-- Блокировка, которую не обойти переустановкой, новым аккаунтом или новой почтой.
-- Запрет держится на признаках: установка, аккаунт, почта, адрес форума. Совпал любой — доступа нет.
-- Функции ext_ping и ext_link не заменяются, а оборачиваются: всё, что они делали раньше, сохраняется.
-- =====================================================================
create table if not exists public.bans (
  id         bigserial primary key,
  kind       text not null check (kind in ('install', 'account', 'email', 'forum')),
  value      text not null,
  reason     text,
  src        uuid not null,                 -- установка, которую отключили (без внешнего ключа: запрет переживает удаление записи)
  auto       boolean not null default false,-- добавлен сам: новая почта или установка того, кто уже под запретом
  via        text,                          -- по какому признаку попался
  created_at timestamptz not null default now(),
  unique (kind, value, src)
);
create table if not exists public.install_hosts (   -- какие форумы установка указывала своими
  install_id uuid not null references public.installs(id) on delete cascade,
  host       text not null,
  last_seen  timestamptz not null default now(),
  primary key (install_id, host)
);
alter table public.bans enable row level security;
alter table public.install_hosts enable row level security;
revoke all on public.bans, public.install_hosts from anon, authenticated;
alter table public.installs add column if not exists approved boolean not null default true;

create or replace function public.norm_host(u text) returns text language sql immutable as $$
  select nullif(regexp_replace(regexp_replace(lower(trim(coalesce(u, ''))), '^[a-z]+://', ''), '^www\.|[/?#:].*$', '', 'g'), '') $$;
-- one.two+tag@gmail.com и onetwo@gmail.com — один и тот же ящик
create or replace function public.norm_email(e text) returns text language sql immutable as $$
  select nullif(case when d in ('gmail.com', 'googlemail.com') then replace(n, '.', '') || '@gmail.com' else n || '@' || d end, '@')
  from (select split_part(split_part(lower(trim(coalesce(e, ''))), '@', 1), '+', 1) as n, split_part(lower(trim(coalesce(e, ''))), '@', 2) as d) x $$;

create or replace function public.trg_install_host() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.norm_host(new.forum_url) is not null then
    insert into public.install_hosts (install_id, host) values (new.id, public.norm_host(new.forum_url)) on conflict (install_id, host) do update set last_seen = now();
  end if;
  return null;
end $$;
create or replace trigger install_host after insert or update of forum_url on public.installs for each row execute function public.trg_install_host();
insert into public.install_hosts (install_id, host) select id, public.norm_host(forum_url) from public.installs where public.norm_host(forum_url) is not null on conflict do nothing;

-- под каким запретом установка (пусто — ни под каким)
create or replace function public.ban_match(p_id uuid) returns public.bans language sql stable security definer set search_path = public as $$
  select b.* from public.bans b, (select i.id, i.user_id, public.norm_email(u.email) as mail from (select p_id as id) p left join public.installs i on i.id = p.id left join auth.users u on u.id = i.user_id) m
  where (b.kind = 'install' and b.value = p_id::text) or (b.kind = 'account' and b.value = m.user_id::text) or (b.kind = 'email' and b.value = m.mail)
     or (b.kind = 'forum' and b.value in (select host from public.install_hosts where install_id = p_id and last_seen > now() - interval '30 days'))
  order by (b.src = p_id) desc, array_position(array['install', 'account', 'email', 'forum'], b.kind), b.id limit 1 $$;

-- отключили установку: под запрет идут она, все установки того же аккаунта, аккаунт, почта и их форумы
create or replace function public.ban_add(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_mail text;
begin
  select i.user_id, public.norm_email(u.email) into v_user, v_mail from public.installs i left join auth.users u on u.id = i.user_id where i.id = p_id;
  insert into public.bans (kind, value, reason, src)
    select x.k, x.v, p_reason, p_id from (
      select 'install' as k, i.id::text as v from public.installs i where i.id = p_id or (v_user is not null and i.user_id = v_user)
      union select 'account', v_user::text union select 'email', v_mail
      union select 'forum', h.host from public.install_hosts h join public.installs i on i.id = h.install_id where i.id = p_id or (v_user is not null and i.user_id = v_user)
    ) x where x.v is not null
  on conflict (kind, value, src) do update set reason = excluded.reason;
end $$;

create or replace function public.trg_install_ban() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'blocked' then perform public.ban_add(new.id, new.block_reason);
  elsif old.status = 'blocked' then delete from public.bans where src = new.id; end if;
  return null;
end $$;
create or replace trigger install_ban after update of status, block_reason on public.installs for each row
  when (new.status = 'blocked' or old.status = 'blocked') execute function public.trg_install_ban();
do $$ declare r record; begin for r in select id, block_reason from public.installs where status = 'blocked' loop perform public.ban_add(r.id, r.block_reason); end loop; end $$;

-- «Одобрять новых вручную»: новая установка ждёт, пока её не пустят. Свои, кто вошёл в уже одобренный аккаунт, проходят сами.
create or replace function public.trg_install_new() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.settings where key = 'approve_new' and value = 'true'::jsonb) then new.approved := false; end if;
  return new;
end $$;
create or replace trigger install_new before insert on public.installs for each row execute function public.trg_install_new();
create or replace function public.install_pending(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.installs i where i.id = p_id and not i.approved
    and not exists (select 1 from public.installs o where o.user_id = i.user_id and o.id <> i.id and o.approved)) $$;

-- обёртка над «на связи»
do $$ begin
  if to_regprocedure('public.ext_ping_core(uuid,text,text,text,text,int)') is null then
    alter function public.ext_ping(uuid, text, text, text, text, int) rename to ext_ping_core;
  end if;
end $$;
revoke all on function public.ext_ping_core(uuid, text, text, text, text, int) from public, anon, authenticated;
create or replace function public.ext_ping(p_id uuid, p_secret text, p_version text, p_forum_name text, p_forum_url text, p_partners int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare res jsonb; b public.bans;
begin
  res := public.ext_ping_core(p_id, p_secret, p_version, p_forum_name, p_forum_url, p_partners);
  b := public.ban_match(p_id);
  if b.id is not null then
    -- попался с новой установкой, аккаунтом или почтой: они тоже под запретом. Форум сам не добавляется, чтобы нельзя было подставить чужой
    insert into public.bans (kind, value, reason, src, auto, via)
      select x.k, x.v, b.reason, b.src, true, case when b.auto then b.via else b.kind || ':' || b.value end from (
        select 'install' as k, p_id::text as v
        union select 'account', i.user_id::text from public.installs i where i.id = p_id
        union select 'email', public.norm_email(u.email) from public.installs i join auth.users u on u.id = i.user_id where i.id = p_id) x
      where x.v is not null on conflict (kind, value, src) do nothing;
    return res || jsonb_build_object('status', 'blocked', 'block_reason', coalesce(b.reason, res ->> 'block_reason'));
  end if;
  if res ->> 'status' = 'active' and public.install_pending(p_id) then
    return res || jsonb_build_object('status', 'blocked', 'pending', true, 'block_reason', 'новая установка ждёт одобрения разработчика');
  end if;
  return res;
end $$;
revoke all on function public.ext_ping(uuid, text, text, text, text, int) from public;
grant execute on function public.ext_ping(uuid, text, text, text, text, int) to anon, authenticated;

-- расширение сообщает и форум рекламной темы: в «Наш форум» можно вписать один адрес, а рекламу класть на другой
create or replace function public.ext_hosts(p_id uuid, p_secret text, p_hosts text[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ext_auth(p_id, p_secret);
  insert into public.install_hosts (install_id, host) select distinct p_id, public.norm_host(h) from unnest(p_hosts[1:5]) h where public.norm_host(h) is not null and length(h) < 300
    on conflict (install_id, host) do update set last_seen = now();
  return jsonb_build_object('ok', true);
end $$;

-- ---------- кабинет
create or replace function public.admin_access() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'installs', coalesce((select jsonb_object_agg(i.id, jsonb_strip_nulls(jsonb_build_object('kind', case when b.auto then split_part(b.via, ':', 1) else b.kind end,
        'value', case when b.auto then substr(b.via, strpos(b.via, ':') + 1) else b.value end, 'reason', b.reason, 'src', b.src,
        'pending', case when b.id is null and public.install_pending(i.id) then true end)))
      from public.installs i left join lateral public.ban_match(i.id) b on true where b.id is not null or not i.approved), '{}'::jsonb),
    'bans', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'value', b.value, 'reason', b.reason, 'src', b.src, 'auto', b.auto, 'at', b.created_at, 'src_name', i.forum_name) order by b.src, b.auto, b.id)
      from public.bans b left join public.installs i on i.id = b.src), '[]'::jsonb));
end $$;
-- снять блокировку целиком: со всех признаков, под которые попала эта установка
create or replace function public.admin_unban(p_id uuid) returns int language plpgsql security definer set search_path = public as $$
declare b public.bans; n int := 0;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  update public.installs set status = 'active', block_reason = null where id = p_id and status = 'blocked';
  loop
    b := public.ban_match(p_id); exit when b.id is null or n > 100;
    update public.installs set status = 'active', block_reason = null where id = b.src and status = 'blocked';
    delete from public.bans where src = b.src; n := n + 1;
  end loop;
  update public.installs set approved = true where id = p_id;
  return n;
end $$;
-- убрать один признак (например, форум с двумя админами) и всех, кто попался только из-за него
create or replace function public.admin_ban_del(p_ban bigint) returns void language plpgsql security definer set search_path = public as $$
declare b public.bans;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  delete from public.bans where id = p_ban returning * into b;
  delete from public.bans where src = b.src and auto and via = b.kind || ':' || b.value;
end $$;

revoke all on function public.trg_install_host(), public.trg_install_ban(), public.trg_install_new(), public.ban_match(uuid), public.ban_add(uuid, text), public.install_pending(uuid) from public, anon, authenticated;
revoke all on function public.admin_access(), public.admin_unban(uuid), public.admin_ban_del(bigint) from public, anon;
grant execute on function public.admin_access(), public.admin_unban(uuid), public.admin_ban_del(bigint) to authenticated;
revoke all on function public.ext_hosts(uuid, text, text[]) from public;
grant execute on function public.ext_hosts(uuid, text, text[]) to anon, authenticated;
notify pgrst, 'reload schema';
