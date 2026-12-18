// Разведка новых форумов (только для установок из списка settings.scout_installs в кабинете).
// Раз в неделю: читаем последние сообщения рекламных тем самых посещаемых форумов каталога (по общей карте тем),
// собираем адреса незнакомых форумов, на главной каждого снимаем «посетили за сутки» и отправляем в кабинет
// (раздел «Разведка»: оттуда форум добавляется в каталог одной кнопкой).
// Запросы идут медленно, строго по одному, с паузой 8–15 с: форумы QuadroBoards блокируют IP за поток запросов.
import { getRuntime, patchRuntime, addLog } from './store.js';
import { CATALOG } from './catalog.js';
import { identity, rpc, applyCatalogPatch, effectivePatch } from './cloud.js';
import { charsetOf } from './fetchpage.js';
import { sleep } from './runner.js';

const WEEK = 7 * 864e5;
const MAX_HUBS = 15, MAX_CHECK = 40, MIN_DAILY = 4;
// картинки, файлы, соцсети и прочие не-форумы, которые встречаются в рекламных листовках
const NOT_FORUM = /(^|\.)(upforme\.ru|forumstatic\.ru|forumupload\.ru|imgur\.com|ibb\.co|postimg\.cc|postimages\.org|radikal\.ru|fastpic\.(ru|org)|imageban\.ru|savepic\.\w+|vk\.com|vk\.cc|t\.me|telegram\.(me|org)|discord\.(gg|com)|youtube\.com|youtu\.be|pinterest\.\w+|tumblr\.com|google\.\w+|yandex\.\w+|ya\.ru|mail\.ru|githubusercontent\.com|github\.com|gstatic\.com|googleusercontent\.com|wikipedia\.org|fonts\.\w+|cdnjs\.\w+|jsdelivr\.net|unsplash\.com|deviantart\.com|artstation\.com|giphy\.com|tenor\.com|gifer\.com|mybb\.ru\/files|i\.\w+\.\w+|img\.\w+\.\w+|s\.\w+\.\w+|static\.\w+\.\w+)$/i;
const hostKey = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
export const SCOUT = { a: 8000, b: 15000 };   // паузы между запросами (тесты их уменьшают)
const pause = (busy, a = SCOUT.a, b = SCOUT.b) => (async () => { await sleep(a + Math.random() * (b - a)); while (busy && busy()) await sleep(30000); })();   // во время прогона бота разведка ждёт

export const scoutEnabled = (rt, id) => { const l = (((rt || {}).cloud || {}).settings || {}).scout_installs; return Array.isArray(l) && l.includes(id); };

export async function scoutTick(isBusy) {
  const rt = await getRuntime(); const { id } = await identity();
  if (!scoutEnabled(rt, id)) return;
  const sc = rt.scout || {};
  if (sc.running && Date.now() - (sc.started || 0) < 4 * 3600e3) return;
  if (sc.last && Date.now() - sc.last < WEEK) return;
  scoutRun({ isBusy }).catch(() => {});
}

async function getText(url) {
  const r = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(25000) });
  const buf = new Uint8Array(await r.arrayBuffer());
  const head = new TextDecoder('latin1').decode(buf.slice(0, 4000));
  return { status: r.status, url: r.url, html: new TextDecoder(charsetOf(r.headers.get('content-type'), head)).decode(buf) };
}
// главная форума: название и «посетили за сутки» (если форум его показывает)
export function readIndex(html) {
  const title = ((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&#39;/g, "'").trim();
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const d = text.match(/посетили за сутки[^)]*?(\d+)/i);
  const o = text.match(/гостей:\s*\d+,\s*пользователей:\s*(\d+)/i);
  const forum = /viewforum\.php|viewtopic\.php|punbb|mybb|phpbb|xenforo|smf/i.test(html);
  return { title: title.slice(0, 200), daily: d ? Number(d[1]) : null, online: o ? Number(o[1]) : null, forum };
}
// адреса из текста сообщений (BBCode или HTML)
export function hostsIn(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/https?:\/\/(?:www\.)?([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+)/gi)) {
    const h = m[1].toLowerCase();
    if (!NOT_FORUM.test(h) && !/\.(png|jpe?g|gif|webp)$/i.test(h)) out.add(h);
  }
  return out;
}

export async function scoutRun({ isBusy = () => false, force = false } = {}) {
  const rt = await getRuntime(); const { id, secret } = await identity();
  if (!scoutEnabled(rt, id)) return { ok: false, error: 'разведка не включена для этой установки в кабинете' };
  if ((rt.scout || {}).running && !force && Date.now() - (rt.scout.started || 0) < 4 * 3600e3) return { ok: false, error: 'разведка уже идёт' };
  await patchRuntime({ scout: { ...(rt.scout || {}), running: true, started: Date.now() } });
  const done = async (p) => { const r2 = await getRuntime(); await patchRuntime({ scout: { ...(r2.scout || {}), running: false, ...p } }); };
  try {
    let seen = [];
    try { seen = await rpc('ext_scout_seen', { p_id: id, p_secret: secret }) || []; } catch (e) { await done({ error: String(e?.message || e) }); return { ok: false, error: 'кабинет не отвечает или не обновлён до 1.28' }; }
    const catalog = applyCatalogPatch(CATALOG, effectivePatch(rt));
    const known = new Set([...seen.map(String), ...((rt.scout || {}).junk || []),
      'rusff.me', 'mybb.ru', 'f-rpg.me', 'rolka.me', 'rolka.su', '0pk.me', 'rolbb.me', 'quadroboards.com', 'mybb2.ru', 'forum2x2.ru', 'borda.ru', 'rpgtop.su', 'webtalk.ru', 'mayakfor.me', 'mirbb.com']);
    for (const i of catalog) for (const u of [i.url, ...String(i.alt || '').split(/\s+/)]) { const h = hostKey(u); if (h) known.add(h); }
    // хабы: рекламные темы самых посещаемых форумов каталога (темы — из общей карты, MyBB/rusff — там есть API)
    const map = ((rt.cloudTopics || {}).map) || {};
    const hubs = catalog.filter((i) => !i.noPr).map((i) => ({ i, t: (map[hostKey(i.url)] || {}).t })).filter((x) => x.t && /viewtopic\.php\?id=\d+/.test(x.t))
      .sort((a, b) => (b.i.visits || 0) - (a.i.visits || 0)).slice(0, MAX_HUBS);
    await addLog(`Разведка: читаю рекламные темы ${hubs.length} форумов каталога…`);
    const cand = new Map();   // host → { n: упоминаний, from: Set(названий хабов) }
    for (const { i, t } of hubs) {
      await pause(isBusy);
      try {
        const u = new URL(t); const tid = (t.match(/[?&]id=(\d+)/) || [])[1];
        const { html } = await getText(`${u.origin}/api.php?method=post.get&topic_id=${tid}&sort_by=id&sort_dir=desc&limit=100`);
        const posts = (JSON.parse(html).response || []);
        const own = hostKey(i.url);
        for (const p of posts) for (const h of hostsIn(p.message || '')) {
          if (h === own || known.has(h)) continue;
          const c = cand.get(h) || { n: 0, from: new Set() }; c.n++; c.from.add(i.name); cand.set(h, c);
        }
      } catch { /* тема не открылась — следующая */ }
    }
    const list = [...cand.entries()].sort((a, b) => b[1].from.size - a[1].from.size || b[1].n - a[1].n).slice(0, MAX_CHECK);
    await addLog(`Разведка: незнакомых адресов ${cand.size}, проверяю ${list.length} самых упоминаемых (медленно, по одному).`);
    const out = []; const junk = new Set((rt.scout || {}).junk || []);
    for (const [h, c] of list) {
      await pause(isBusy);
      try {
        let r; try { r = await getText(`https://${h}/`); } catch { r = await getText(`http://${h}/`); }
        const x = readIndex(r.html);
        if (!x.forum) { junk.add(h); continue; }
        let origin = `https://${h}`; try { if (r.url) origin = new URL(r.url).origin; } catch {}
        out.push({ host: h, url: origin, name: x.title || h, daily: x.daily, online: x.online, mentions: c.n, seen_in: [...c.from].slice(0, 5).join(', ') });
      } catch { junk.add(h); }
    }
    if (out.length) { try { await rpc('ext_scout_report', { p_id: id, p_secret: secret, p_items: out }); } catch (e) { await done({ error: String(e?.message || e) }); return { ok: false, error: 'не удалось отправить в кабинет' }; } }
    const live = out.filter((x) => (x.daily || 0) >= MIN_DAILY).length;
    await addLog(`Разведка: проверено ${out.length} форумов, живых (от ${MIN_DAILY} аккаунтов в сутки) — ${live}. Они в кабинете, раздел «Разведка».`, 'ok');
    await done({ last: Date.now(), checked: out.length, live, error: null, junk: [...junk].slice(-500) });
    return { ok: true, checked: out.length, live };
  } catch (e) {
    await done({ error: String(e?.message || e) });
    return { ok: false, error: String(e?.message || e) };
  }
}
