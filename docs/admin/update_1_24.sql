-- Обновление до 1.22.5: лимиты запуска настраиваются в админке.
-- Общие значения (settings.limits) и индивидуальные (installs.limits; пустое = общие).

alter table public.installs add column if not exists limits jsonb;

insert into public.settings (key, value)
values ('limits', '{"maxPerDay":30,"maxPerForum":3,"maxPerThread":1,"maxExchangesPerDay":6}'::jsonb)
on conflict (key) do nothing;

create or replace function public.admin_list_users() returns jsonb
language plpgsql stable security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.last_seen desc) from (
      select i.id, i.forum_name, i.forum_url, i.version, i.partners, i.created_at, i.last_seen, i.status, i.block_reason,
             i.plan, i.paid_until, i.note, i.runs_total, i.ok_total, i.bad_total, i.limits,
             i.user_id, u.email as account_email
      from public.installs i left join auth.users u on u.id = i.user_id
    ) x), '[]'::jsonb);
end $$;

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
    'settings', coalesce((select jsonb_object_agg(s.key, s.value) from public.settings s), '{}'::jsonb),
    'limits', coalesce((select value from public.settings where key = 'limits'), '{}'::jsonb) || coalesce(r.limits, '{}'::jsonb));
end $$;
grant execute on function public.ext_ping(uuid, text, text, text, text, int) to anon, authenticated;
