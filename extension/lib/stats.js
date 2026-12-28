// Статистика: полный учёт обменов (очередь для кабинета), посещаемость своего форума, расчёты для вкладки «Статистика».
// В кабинет уходит: адрес форума-партнёра, получилось или нет, причина неудачи, время, версия. Тексты, логины и пароли — нет.
// Посещаемость своего форума и сами расчёты остаются в этом браузере.
import { getConfig, getRuntime, patchRuntime } from './store.js';
import { identity, rpc } from './cloud.js';
import { charsetOf } from './fetchpage.js';
import { cleanReason } from './press.js';

const hostKey = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, '').toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
const DAY = 864e5;

// ---------- очередь обменов для кабинета (свой ключ хранилища; записи строго по одной)
const Q_MAX = 1000, Q_SEND = 100, Q_RETRY = 30 * 60e3;
let chain = Promise.resolve();
const locked = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
const getQ = async () => (await chrome.storage.local.get('xq')).xq || [];

export const SKIP = new Set(['dry_run', 'skipped_last_own']);
export function queueExchange({ status, host, src, ms, flag, error }) {
  if (SKIP.has(status)) return Promise.resolve();
  const ok = status === 'ok';
  const it = { eid: crypto.randomUUID().replace(/-/g, '').slice(0, 20), ts: Date.now(), host: hostKey(host), ok, src: src || 'manual',
    ms: Math.max(0, Math.round(ms || 0)), v: chrome.runtime.getManifest().version };
  if (!ok) { it.code = flag ? flag.code : status; it.label = flag ? flag.label : cleanReason(error || status).slice(0, 120); }
  return locked(async () => { const q = await getQ(); q.push(it); await chrome.storage.local.set({ xq: q.slice(-Q_MAX) }); });
}
let flushing = false, nextTry = 0;
export async function flushExchanges(now = Date.now()) {
  if (flushing || now < nextTry) return 0;
  flushing = true; let sent = 0;
  try {
    for (let i = 0; i < 10; i++) {
      const part = (await getQ()).slice(0, Q_SEND);
      if (!part.length) break;
      const { id, secret } = await identity();
      await rpc('ext_exchanges', { p_id: id, p_secret: secret, p_items: part });
      const done = new Set(part.map((x) => x.eid)); sent += part.length;
      await locked(async () => { await chrome.storage.local.set({ xq: (await getQ()).filter((x) => !done.has(x.eid)) }); });
    }
  } catch { nextTry = now + Q_RETRY; /* кабинет недоступен или не обновлён до 1.31: очередь подождёт */ }
  finally { flushing = false; }
  return sent;
}

// ---------- «Ворон в цифрах»: общая сумма обменов всех пользователей (без имён)
export async function syncNumbers() {
  const r = await getRuntime(); const n = r.numbers || {};
  if (Date.now() - (n.tried || 0) < 6 * 3600e3) return;
  await patchRuntime({ numbers: { ...n, tried: Date.now() } });
  try {
    const { id, secret } = await identity(); const x = await rpc('ext_numbers', { p_id: id, p_secret: secret });
    if (x && typeof x.total === 'number') await patchRuntime({ numbers: { total: x.total, week: x.week || 0, forums: x.forums || 0, tried: Date.now() } });
  } catch { /* останется прошлое значение */ }
}

// ---------- посещаемость своего форума: «посетили за сутки» с главной, несколько раз в день одна страница; храним наибольшее за день
export function readDaily(html) {
  const text = String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const m = text.match(/посетили за сутки[^)]{0,80}?(\d+)/i);
  return m ? Number(m[1]) : null;
}
export const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export async function visitsTick(now = Date.now()) {
  const url = ((await getConfig()).exchange.our || {}).url; if (!/^https?:\/\//.test(url || '')) return;
  const host = hostKey(url); const all = (await chrome.storage.local.get('visits')).visits || {};
  const v = all[host] || { days: {} };
  if (now - (v.tried || 0) < 6 * 3600e3) return;
  v.tried = now; all[host] = v; await chrome.storage.local.set({ visits: all });
  try {
    const r = await fetch(url.replace(/\/+$/, '') + '/', { credentials: 'omit', signal: AbortSignal.timeout(25000) });
    if (!r.ok) return;
    const buf = new Uint8Array(await r.arrayBuffer());
    const n = readDaily(new TextDecoder(charsetOf(r.headers.get('content-type'), new TextDecoder('latin1').decode(buf.slice(0, 4000)))).decode(buf));
    v.shown = n !== null;
    if (n !== null) { const k = dayKey(now); v.days[k] = Math.max(v.days[k] || 0, n); const ks = Object.keys(v.days).sort(); for (const old of ks.slice(0, -400)) delete v.days[old]; }
    await chrome.storage.local.set({ visits: all });
  } catch { /* форум не ответил — в следующий раз */ }
}

// ---------- расчёты (чистые функции: их проверяют тесты)
export const exchangesOnly = (history) => (history || []).filter((h) => h.kind === 'exchange' && !SKIP.has(h.status));
const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const addDays = (ts, n) => { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); };

export function computeStats(history, days, now = Date.now(), visits = null) {
  const from = addDays(startOfDay(now), -(days - 1));
  const list = exchangesOnly(history).filter((h) => h.ts >= from && h.ts <= now + DAY);
  const step = days > 92 ? 7 : 1; const n = Math.ceil(days / step);
  const buckets = Array.from({ length: n }, (_, i) => ({ from: addDays(from, i * step), to: Math.min(addDays(from, (i + 1) * step), addDays(startOfDay(now), 1)), ok: 0, bad: 0, guests: null }));
  const find = (ts) => { for (let i = Math.min(n - 1, Math.max(0, Math.floor((ts - from) / DAY / step) - 1)); i < n; i++) if (ts < buckets[i].to) return buckets[i]; return buckets[n - 1]; };
  const partners = new Map(), flyers = new Map(); let ok = 0, bad = 0, ms = 0, timed = 0;
  for (const h of list) {
    const good = h.status === 'ok'; const b = find(h.ts); if (good) { ok++; b.ok++; if (h.ms) { ms += h.ms; timed++; } } else { bad++; b.bad++; }
    const key = h.host || h.forum || '?'; const p = partners.get(key) || { host: key, name: h.forum || key, ok: 0, bad: 0, last: 0, url: null };
    if (good) { p.ok++; if (h.ts >= p.last) { p.last = h.ts; p.url = h.postUrl || p.url; } } else p.bad++;
    if (h.forum) p.name = h.forum; partners.set(key, p);
    if (good && h.ad) { const f = flyers.get(h.ad) || { ad: h.ad, n: 0, last: 0 }; f.n++; f.last = Math.max(f.last, h.ts); flyers.set(h.ad, f); }
  }
  if (visits && visits.days) for (const b of buckets) { const vals = []; for (let t = b.from; t < b.to; t = addDays(t, 1)) { const x = visits.days[dayKey(t)]; if (typeof x === 'number') vals.push(x); } if (vals.length) b.guests = Math.round(vals.reduce((a, x) => a + x, 0) / vals.length); }
  return { ok, bad, rate: ok + bad ? Math.round(ok / (ok + bad) * 100) : null, forums: [...partners.values()].filter((p) => p.ok).length, secs: timed ? Math.round(ms / timed / 1000) : null,
    step, buckets, partners: [...partners.values()].sort((a, b) => b.ok - a.ok || a.bad - b.bad || b.last - a.last), flyers: [...flyers.values()].sort((a, b) => b.n - a.n) };
}

// Итоги года: в январе показываем прошлый год, пока в новом мало данных
export function summaryYear(now = Date.now()) { const d = new Date(now); return d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear(); }
export function yearSummary(history, year) {
  const all = exchangesOnly(history).filter((h) => h.status === 'ok' && new Date(h.ts).getFullYear() === year).sort((a, b) => a.ts - b.ts);
  if (!all.length) return { year, total: 0 };
  const cnt = (f) => { const m = new Map(); for (const h of all) { const k = f(h); m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const days = cnt((h) => dayKey(h.ts)); const names = {}; for (const h of all) names[h.host || h.forum] = h.forum || h.host;
  const top = cnt((h) => h.host || h.forum); const hour = cnt((h) => new Date(h.ts).getHours())[0][0];
  let best = 0, cur = 0, prev = null;   // самая длинная серия дней подряд
  for (const k of days.map((d) => d[0]).sort()) { const t = new Date(k + 'T12:00:00').getTime(); cur = prev !== null && Math.round((t - prev) / DAY) === 1 ? cur + 1 : 1; best = Math.max(best, cur); prev = t; }
  return { year, total: all.length, forums: top.length, since: all[0].ts, bestDay: days[0][0], bestDayN: days[0][1], friend: names[top[0][0]], friendN: top[0][1], streak: best, hour, activeDays: days.length };
}
