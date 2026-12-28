// Связь с админ-кабинетом (Supabase). Передаётся: случайный ID установки, название и адрес «Нашего форума»,
// версия, число партнёров, итоги прогонов и обмены по форумам (адрес, получилось или нет, причина), нажатия кнопок запуска. Тексты, логины и пароли НЕ передаются.
import { getConfig, getRuntime, patchRuntime, addLog } from './store.js';

export const CLOUD = {
  url: 'https://efzuddzuvuwdchppjtxu.supabase.co',
  key: 'sb_publishable_FMUFwvVzJfWDDOI0Oh-gTg_EBrNaccq',   // публичный ключ (его можно показывать; секретный ключ здесь не хранится)
};
const on = () => !!(CLOUD.url && CLOUD.key);

const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); };
export async function identity() {
  const r = await getRuntime();
  if (r.cloudId && r.cloudSecret) return { id: r.cloudId, secret: r.cloudSecret };
  const id = crypto.randomUUID(); const secret = rand(24);
  await patchRuntime({ cloudId: id, cloudSecret: secret });
  return { id, secret };
}

export async function rpc(fn, body) {
  const r = await fetch(`${CLOUD.url.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: CLOUD.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`кабинет ответил ${r.status}: ${t.slice(0, 160)}`);
  return t ? JSON.parse(t) : null;
}

// Отметка «на связи»: получаем статус доступа, тариф, объявления и общие настройки (правки каталога).
// форумы, куда бот кладёт чужую рекламу: «Наш форум» и форум нашей рекламной темы (обычно это один адрес)
const ourHosts = (cfg) => { const o = cfg.exchange.our || {}; return [...new Set([o.url, o.adThread].filter(Boolean).map(hostKey).filter(Boolean))].sort(); };
export async function cloudPing() {
  const { id, secret } = await identity();   // ID создаём сразу: он нужен и без кабинета (показывается в «Ещё»)
  if (!on()) return null;
  try {
    const cfg = await getConfig(); const our = cfg.exchange.our || {};
    const hosts = ourHosts(cfg);
    if (hosts.length > 1) { try { await rpc('ext_hosts', { p_id: id, p_secret: secret, p_hosts: hosts }); } catch { /* кабинет ещё не обновлён до 1.32 */ } }
    const res = await rpc('ext_ping', { p_id: id, p_secret: secret, p_version: chrome.runtime.getManifest().version,
      p_forum_name: our.name || '', p_forum_url: our.url || '', p_partners: (cfg.exchange.partners || []).length });
    await patchRuntime({ cloud: { ...res, ts: Date.now(), hosts: hosts.join(' ') } });
    return res;
  } catch (e) {
    const r = await getRuntime();
    await patchRuntime({ cloud: { ...(r.cloud || {}), error: String(e?.message || e), errTs: Date.now() } });
    return null;
  }
}

// Итоги прогона (без логинов, паролей и текстов реклам)
export async function cloudReport({ dry, ok, bad, ms, partners, failures }) {
  if (!on()) return;
  try {
    const { id, secret } = await identity();
    await rpc('ext_report', { p_id: id, p_secret: secret, p_dry: !!dry, p_ok: ok | 0, p_bad: bad | 0, p_ms: Math.round(ms || 0),
      p_partners: partners | 0, p_failures: (failures || []).slice(0, 300) });
  } catch { /* кабинет недоступен — работе бота это не мешает */ }
}

// Можно ли работать: доступ не отозван, а если включена обязательная подписка — она оплачена.
// Если кабинет недоступен, работаем по последнему ответу, но не дольше 3 дней (settings.offline_hours); чистая установка без ответа не запускается.
// Привязка почты обязательна. Для тех, у кого расширение уже стояло, действует льготный срок (по умолчанию 7 дней);
// у новой установки его нет. Администратор может отключить требование (settings.require_email = false) или изменить срок (settings.email_grace_days).
export async function emailState() {
  const r = await getRuntime(); const c = r.cloud || {};
  if (c.settings && c.settings.require_email === false) return { need: false };
  if (r.cloudAuth && r.cloudAuth.access) return { need: false };
  let until = r.emailGrace;
  if (typeof until !== 'number') {
    const d = Number(c.settings && c.settings.email_grace_days);
    until = Date.now() + (Number.isFinite(d) && d >= 0 ? d : 7) * 864e5;
    await patchRuntime({ emailGrace: until });
  }
  const left = until - Date.now();
  return { need: true, blocked: left <= 0, left, until };
}

export async function cloudAllowed() {
  const em = await emailState();
  if (em.need && em.blocked) return { ok: false, code: 'email', why: 'привяжите почту: «Ещё» → «Аккаунт» → «Регистрация» или «Войти»' };
  const c = (await getRuntime()).cloud;
  const noLink = 'нет связи с кабинетом, доступ не проверить. Проверьте интернет (или VPN) и запустите ещё раз';
  if (!c || !c.ts) return { ok: false, code: 'offline', why: noLink };
  if (c.status === 'blocked' && c.pending) return { ok: false, code: 'pending', why: 'новая установка ждёт одобрения разработчика' };
  if (c.status === 'blocked') return { code: 'blocked', ok: false, why: 'доступ к боту отключён' + (c.block_reason ? `: ${c.block_reason}` : '') };
  const oh = Number(c.settings && c.settings.offline_hours); const age = Date.now() - c.ts;
  if (age > (Number.isFinite(oh) && oh > 0 ? oh : 72) * 3600e3 || age < -3600e3) return { ok: false, code: 'offline', why: noLink };
  if (c.hosts !== undefined && c.hosts !== ourHosts(await getConfig()).join(' ')) return { ok: false, code: 'offline', why: noLink };   // форум сменили, а кабинет о нём ещё не знает
  if (!em.need && c.linked === false && !(c.settings && c.settings.require_email === false)) return { ok: false, code: 'link', why: 'почта не привязалась к этой установке: выйдите из аккаунта и войдите снова' };
  const need = c.settings && c.settings.require_plan === true;
  if (need) {
    const paid = c.plan && c.plan !== 'free' && (!c.paid_until || new Date(c.paid_until).getTime() > Date.now());
    if (!paid) return { ok: false, why: 'нужна подписка: оплатите её и сообщите свой ID из «Ещё» → «Аккаунт»' };
  }
  return { ok: true };
}

// Свежий ответ кабинета: перед запуском всегда, по расписанию и во время прогона — если прошлому больше maxAge
let lastTry = 0;
export async function cloudFresh(maxAge = 0) {
  const c = (await getRuntime()).cloud; const cfg = await getConfig();
  const stale = !c || !c.ts || Date.now() - c.ts > maxAge || c.hosts !== ourHosts(cfg).join(' ');
  if (stale && (!maxAge || Date.now() - lastTry > 60e3)) { lastTry = Date.now(); await cloudPing(); }
}

export async function cloudGate(log = addLog) {
  const a = await cloudAllowed();
  if (!a.ok) await log(`Бот не запущен — ${a.why}.`, 'bad');
  return a.ok;
}

// Правки каталога из кабинета: hide — скрыть адреса, add — новые форумы, edit — поправить поля по адресу
// Хосты «не для пиара»: из встроенного каталога (noPr) и из админ-кабинета (catalog_patch.nopr / edit.noPr)
export function noPrHosts(list, patch) {
  const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, '').toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
  const out = new Set();
  for (const i of applyCatalogPatch(list, patch)) if (i.noPr) for (const u of [i.url, ...String(i.alt || '').split(/\s+/).filter(Boolean)]) out.add(host(u));
  for (const h of ((patch && patch.nopr) || [])) out.add(host(h));
  return out;
}
export function applyCatalogPatch(list, patch) {
  if (!patch || typeof patch !== 'object') return list;
  const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, '').toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
  const hosts = (i) => [i.url, ...String(i.alt || '').split(/\s+/).filter(Boolean)].map(host);
  const hide = new Set((patch.hide || []).map(host));
  const edit = {}; for (const [k, v] of Object.entries(patch.edit || {})) edit[host(k)] = v;
  const out = [];
  for (const i of list) {
    const hs = hosts(i);
    if (hs.some((h) => hide.has(h))) continue;
    const e = hs.map((h) => edit[h]).find(Boolean);
    const np = (patch.nopr || []).map(host).some((h) => hs.includes(h));
    const ok = (patch.pr_ok || []).map(host).some((h) => hs.includes(h));   // админ снял встроенную пометку
    const v = e ? { ...i, ...e, id: i.id } : i;
    out.push(np ? { ...v, noPr: true } : ok ? { ...v, noPr: false } : v);
  }
  const have = new Set(out.flatMap(hosts));
  let n = 0;
  for (const a of (patch.add || [])) {
    if (!a || !a.url || !a.name || have.has(host(a.url))) continue;
    out.push({ genre: 'другое', tags: [], status: 'активный', graphics: 'не указано', org: 'не указано', alt: '', pr: { raw: '' }, rules: '', wins: '', comment: '', ...a, id: 'cab' + (++n) + '_' + host(a.url) });
    have.add(host(a.url));
  }
  return out;
}

// ---------- общая карта рекламных тем (все установки делятся тем, что нашли)
const hostKey = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, '').toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
const TOPICS_TTL = 6 * 3600e3;
export async function cloudTopicsSync(force = false) {
  if (!on()) return null;
  const r = await getRuntime();
  if (!force && r.cloudTopics && Date.now() - (r.cloudTopics.ts || 0) < TOPICS_TTL) return r.cloudTopics.map;
  try {
    const { id, secret } = await identity();
    const map = await rpc('ext_topics_get', { p_id: id, p_secret: secret });
    if (map && typeof map === 'object') { await patchRuntime({ cloudTopics: { ts: Date.now(), map } }); return map; }
  } catch { /* кабинет без обновления 1.28 или недоступен — работаем как раньше */ }
  return (r.cloudTopics || {}).map || null;
}
// Тема из общей карты для партнёра (если своей запомненной нет)
export function cloudThreadFor(rt, url) {
  const e = (((rt || {}).cloudTopics || {}).map || {})[hostKey(url)];
  return e && e.t && !e.s ? e.t : null;
}
// Что узнали за прогон: удачная тема или «рекламы нет» — в общую карту
export async function cloudTopicsReport(items) {
  if (!on() || !items || !items.length) return;
  try { const { id, secret } = await identity(); await rpc('ext_topics_report', { p_id: id, p_secret: secret, p_items: items.slice(0, 300) }); } catch {}
}
// Правки каталога из кабинета + «рекламы нет» по общей карте (подтвердили 2+ установки или отмечено в кабинете).
// Снятая в кабинете пометка (pr_ok) и ручные правки полей важнее карты.
export function effectivePatch(rt) {
  const base = ((((rt || {}).cloud || {}).settings || {}).catalog_patch) || {};
  const map = (((rt || {}).cloudTopics || {}).map) || {};
  const okSet = new Set((base.pr_ok || []).map(hostKey));
  const edit = { ...(base.edit || {}) }; const editHosts = new Set(Object.keys(edit).map(hostKey));
  const LABEL = { no_pr: 'нет PR-входа', no_thread: 'нет темы рекламы', hidden: 'разделы скрыты', unsupported: 'движок не поддерживается' };
  let changed = false;
  for (const [h, e] of Object.entries(map)) {
    if (!e || !e.s || okSet.has(h) || editHosts.has(h)) continue;
    edit[h] = { noPr: true, noPrReason: `${e.l || LABEL[e.s] || 'рекламы нет'} — по общей карте${e.n ? ` (подтвердили ${e.n} установки)` : ''}` }; changed = true;
  }
  return changed ? { ...base, edit } : base;
}
