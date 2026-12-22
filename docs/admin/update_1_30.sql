-- Обновление до 1.30: журнал действий администратора в кабинете (раздел «Журнал действий»).
-- Выполнить один раз в Supabase → SQL Editor. Повторный запуск ничего не ломает.
-- Без этой таблицы кабинет работает как раньше, просто ничего не записывает в журнал.

create table if not exists public.admin_log (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  admin text,                    -- почта администратора
  action text not null,          -- что сделано
  target text,                   -- над чем (форум, пользователь, настройка)
  details jsonb,                 -- краткие подробности
  undo jsonb,                    -- как откатить: [{table, key, patch}]
  undone boolean not null default false
);

alter table public.admin_log enable row level security;
drop policy if exists admin_all on public.admin_log;
create policy admin_all on public.admin_log for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.admin_log from anon;
grant select, insert, update on public.admin_log to authenticated;
