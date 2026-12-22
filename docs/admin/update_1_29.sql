-- Обновление до 1.29: защита общей карты рекламных тем от подмены.
-- Выполнить один раз в Supabase → SQL Editor. Повторный запуск ничего не ломает. Расширение менять не нужно.
--
-- Было: любая установка, сообщившая об удачном обмене, сразу перезаписывала тему форума в общей карте.
-- Стало: тема меняется на другую, только если
--   (а) прежняя запись пустая или устарела (последний удачный обмен по ней был больше 30 дней назад), или
--   (б) ту же новую тему за последние 14 дней сообщила ещё одна, другая установка.
-- Пока подтверждения нет, новая тема лежит в topic_map_cand как кандидат и на карту не влияет.
-- Темы, закреплённые в кабинете (pinned_thread), по-прежнему важнее всего и этой правкой не затрагиваются.

create table if not exists public.topic_map_cand (
  host text not null,
  install_id uuid not null,
  thread text not null,
  title text,
  ts timestamptz not null default now(),
  primary key (host, install_id)
);

alter table public.topic_map_cand enable row level security;
drop policy if exists admin_all on public.topic_map_cand;
create policy admin_all on public.topic_map_cand for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.topic_map_cand from anon;
grant select, insert, update, delete on public.topic_map_cand to authenticated;

-- Отчёт расширения после прогона: [{host, ok:true, thread, title}] или [{host, ok:false, code, label}]
create or replace function public.ext_topics_report(p_id uuid, p_secret text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.installs; it jsonb; h text; th text; ti text; m public.topic_map; found_row boolean;
begin
  r := public.ext_auth(p_id, p_secret);
  for it in select x from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality as t(x, n) where n <= 300 loop
    h := lower(left(coalesce(it ->> 'host', ''), 200));
    if h = '' then continue; end if;
    if coalesce((it ->> 'ok')::boolean, false) then
      th := nullif(left(coalesce(it ->> 'thread', ''), 400), '');
      ti := nullif(left(coalesce(it ->> 'title', ''), 200), '');
      select * into m from public.topic_map where host = h;
      found_row := found;
      if not found_row or m.thread is null or th is null or m.thread = th
         or m.last_ok is null or m.last_ok < now() - interval '30 days' then
        -- та же тема, пустая или устаревшая запись: принимаем как раньше
        insert into public.topic_map as tm (host, thread, title, ok_count, last_ok, updated_at)
          values (h, th, ti, 1, now(), now())
        on conflict (host) do update set thread = coalesce(excluded.thread, tm.thread), title = coalesce(excluded.title, tm.title),
          ok_count = tm.ok_count + 1, last_ok = now(), updated_at = now();
        delete from public.topic_map_cand where host = h;
      else
        -- другая тема, чем в карте: запоминаем как кандидата, меняем только при подтверждении другой установкой
        insert into public.topic_map_cand as c (host, install_id, thread, title, ts)
          values (h, p_id, th, ti, now())
        on conflict (host, install_id) do update set thread = excluded.thread, title = excluded.title, ts = now();
        if exists (select 1 from public.topic_map_cand
                   where host = h and thread = th and install_id <> p_id and ts > now() - interval '14 days') then
          update public.topic_map set thread = th, title = coalesce(ti, title), ok_count = ok_count + 1, last_ok = now(), updated_at = now()
            where host = h;
          delete from public.topic_map_cand where host = h;
        end if;
      end if;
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

revoke all on function public.ext_topics_report(uuid, text, jsonb) from public;
grant execute on function public.ext_topics_report(uuid, text, jsonb) to anon, authenticated;
