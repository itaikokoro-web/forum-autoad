import { getConfig, setConfig, getHistory, addHistory, getRuntime, patchRuntime, addLog, hostOf } from './lib/store.js';
import { pickJob, nextWait, dueReason, inActiveHours, dayStart, pickExchange, dueExchange, flagFor, activeFlag, REMOVE_CODES, setNoPr, isNoPr } from './lib/schedule.js';
import { CATALOG } from './lib/catalog.js';
import { noPrHosts } from './lib/cloud.js';
import { executeExchange, prepareExchange, publishExchange } from './lib/exchange.js';
import { Tabber } from './lib/runner.js';
import { executeJob, sleep, clearBlockRules } from './lib/runner.js';
clearBlockRules();
import { render, hash } from './lib/spintax.js';
import { linkInstall } from './lib/account.js';
import { press, flushPresses, cleanReason } from './lib/press.js';
import { cloudPing, cloudReport, cloudGate, cloudAllowed, cloudFresh, emailState, cloudTopicsSync, cloudTopicsReport, cloudThreadFor, effectivePatch } from './lib/cloud.js';
import { scoutTick, scoutRun } from './lib/scout.js';
import { queueExchange, flushExchanges, syncNumbers, visitsTick } from './lib/stats.js';
// форумы «не для пиара» (каталог + админ-кабинет) — обновляем перед каждым выбором партнёров
async function refreshNoPr() { try { const rt = await getRuntime(); setNoPr(noPrHosts(CATALOG, effectivePatch(rt))); } catch {} }

let busy = false;
let stopRequested = false;

async function setBadge(enabled) {
  await chrome.action.setBadgeText({ text: enabled ? 'ON' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
}

// 1.19.3: раньше при добавлении партнёров (из каталога и вручную) в каждую карточку копировались ник и пароль
// из «Наш форум». Это аккаунт НАШЕГО форума (часто личный аккаунт админа) — на чужих форумах бот входил под ним
// вместо кнопки PR-входа. Убираем такие копии: одинаковая пара «логин+пароль» в 3+ карточках или совпадающая с «Наш форум».
// Логины, вписанные в отдельные карточки вручную, не трогаем.
async function migrateCopiedCreds() {
  const r = await getRuntime(); if (r.migr1193) return;
  const c = await getConfig(); const our = c.exchange.our || {}; const parts = c.exchange.partners || [];
  const key = (p) => (p.nick || '').trim().toLowerCase() + '\u0000' + (p.password || '');
  const cnt = {}; for (const p of parts) if (p.nick || p.password) cnt[key(p)] = (cnt[key(p)] || 0) + 1;
  const ourKey = key(our); const ourNick = (our.nick || '').trim().toLowerCase();
  const fixed = [];
  for (const p of parts) {
    if (!p.nick && !p.password) continue;
    const copied = cnt[key(p)] >= 3 || (our.nick && key(p) === ourKey) || (!p.password && ourNick && (p.nick || '').trim().toLowerCase() === ourNick);
    if (copied) { p.nick = ''; p.password = ''; fixed.push(p.id); }
  }
  if (fixed.length) {
    await setConfig(c);
    const flags = { ...(r.partnerFlags || {}) }; for (const id of fixed) if (flags[id] && /login/.test(flags[id].code || '')) delete flags[id];
    await patchRuntime({ partnerFlags: flags });
    await addLog(`Обновление 1.19.3: у ${fixed.length} партнёров убраны ник и пароль, скопированные из «Наш форум» — на форумах партнёров бот входит кнопкой PR-входа.`, 'warn');
  }
  await patchRuntime({ migr1193: true });
}

// 1.19.5: одноразовый сброс запомненного (выученные темы и ники PR-входа, пометки неудач, кэш рекламы, блокировки, очередь).
// Партнёры, пароли, «Наш форум», шаблоны и журнал/история остаются.
async function resetMemory1195() {
  const r = await getRuntime(); if (r.migr1195) return;
  await patchRuntime({ exchangeState: {}, discovered: {}, adCache: {}, prNicks: {}, partnerFlags: {}, nextAllowed: {}, blockedUntil: {}, busyUntil: 0, migr1195: true });
  await addLog('Обновление 1.19.5: сброшено запомненное (темы реклам, ники PR-входа, пометки неудач, блокировки). Партнёры и настройки сохранены.', 'warn');
}

// запуск при каждом старте сервис-воркера (onInstalled/onStartup срабатывают не всегда, напр. после перезагрузки расширения)
// Если Chrome остановил фоновый скрипт посреди прогона, прогон остался «идёт» навсегда: при новом старте закрываем его.
(async () => {
  const r = await getRuntime();
  if (r.run && r.run.active) {
    await patchRuntime({ run: { ...r.run, active: false, current: '', endedAt: Date.now() }, busyUntil: 0 });
    await addLog('Прошлый прогон оборвался (Chrome остановил фоновую работу расширения). Отметила его завершённым — можно запускать снова.', 'warn');
  }
})().catch(() => {});
resetMemory1195().catch((e) => console.warn('migr1195', e));
migrateCopiedCreds().catch(() => {});

chrome.runtime.onInstalled.addListener(async (det) => {
  await ensureAlarm();
  if (det && det.reason === 'install') await patchRuntime({ emailGrace: 0 });   // новая установка: почта нужна сразу
  try { await migrateCopiedCreds(); } catch (e) { console.warn('migr1193', e); }
  try { await resetMemory1195(); } catch (e) { console.warn('migr1195', e); }
  try {   // 1.17: капчу больше не пропускаем, а зовём человека
    const r = await getRuntime();
    if (!r.migr117) { const c = await getConfig(); c.settings.captchaMode = 'wait'; await setConfig(c); await patchRuntime({ migr117: true }); }
  } catch {}
  const r = await getRuntime();
  await setBadge(r.enabled);
});
chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  try { await migrateCopiedCreds(); } catch {}
  try { await resetMemory1195(); } catch {}
  setTimeout(() => autoUpdateCheck(true), 15000);
  await setBadge((await getRuntime()).enabled);
});
async function ensureAlarm() {
  const a = await chrome.alarms.get('tick');
  if (!a) chrome.alarms.create('tick', { periodInMinutes: 1, delayInMinutes: 0.2 });
}
async function cloudTick(force) {   // отметка в админ-кабинете: при запуске и раз в 3 часа; общая карта тем — раз в 6 часов
  try { const c = (await getRuntime()).cloud; if (force || !c || !c.ts || Date.now() - c.ts > 3 * 3600e3) await cloudPing(); } catch {}
  try { await cloudTopicsSync(!!force); } catch {}
  try { if (!busy) scoutTick(() => busy); } catch {}
  try { await flushPresses(); await flushExchanges(); await syncNumbers(); if (!busy) await visitsTick(); } catch {}   // статистика
}
cloudTick(false);
chrome.alarms.onAlarm.addListener((al) => { if (al.name === 'tick') { tick(); autoUpdateCheck(false); cloudTick(false); } });

// ---------- обновления с GitHub
const UPD = { versionUrl: 'https://raw.githubusercontent.com/itaikokoro-web/forum-autoad/main/version.json', host: 'com.forum_autoad.updater' };
const newer = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
};
const native = (msg) => new Promise((res) => {
  try {
    chrome.runtime.sendNativeMessage(UPD.host, msg, (r) => {
      const e = chrome.runtime.lastError;
      if (e) res({ ok: false, noHelper: /not found|forbidden|not allowed|access/i.test(e.message || ''), error: e.message });
      else res(r || { ok: false, error: 'помощник не ответил' });
    });
  } catch (e) { res({ ok: false, noHelper: true, error: String(e?.message || e) }); }
});
async function checkUpdate({ install = false, auto = false } = {}) {
  const cur = chrome.runtime.getManifest().version;
  let info;
  try {
    const r = await fetch(UPD.versionUrl + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('GitHub ответил ' + r.status);
    info = await r.json();
  } catch (e) {
    const out = { ok: false, cur, error: 'не удалось проверить: ' + (e?.message || e), ts: Date.now() };
    await patchRuntime({ update: out }); return out;
  }
  const out = { ok: true, cur, latest: String(info.version || ''), has: newer(info.version || '0', cur), ts: Date.now() };
  if (out.has && install) {
    if (busy) out.error = 'бот сейчас работает: обновлюсь, когда он закончит';
    else {
      await addLog(`Обновляю расширение: ${cur} → ${info.version}…`);
      const r = await native({ cmd: 'update', url: info.zip, version: info.version });
      if (r.ok) {
        await patchRuntime({ update: { ...out, installing: info.version } });
        await addLog(`Файлы версии ${info.version} установлены, перезапускаю расширение.`, 'ok');
        setTimeout(() => chrome.runtime.reload(), 500);
        return { ...out, installing: info.version };
      }
      out.noHelper = !!r.noHelper;
      out.error = r.noHelper ? 'помощник обновлений не установлен' : 'помощник: ' + (r.error || 'ошибка');
      if (!auto || !r.noHelper) await addLog('Обновление не установлено: ' + out.error, 'warn');
    }
  }
  await patchRuntime({ update: out });
  return out;
}
async function autoUpdateCheck(force) {
  try {
    const rt = await getRuntime(); const cfg = await getConfig();
    if (!force && Date.now() - ((rt.update || {}).ts || 0) < 6 * 3600e3) return;
    await checkUpdate({ install: cfg.settings.autoUpdate !== false, auto: true });
  } catch {}
}

function renderFor(cfg, job, hist) {
  const tpl = cfg.templates[job.template];
  if (tpl === undefined) throw new Error(`шаблон «${job.template}» не найден`);
  const vars = { forum_name: job.forum, ...cfg.variables };
  const prev = new Set(hist.filter((e) => e.jobId === job.id && e.status === 'ok' && e.hash).slice(-5).map((e) => e.hash));
  let text = '', h = '';
  for (let i = 0; i < 20; i++) {
    text = render(tpl, vars);
    h = hash(text);
    if (!prev.has(h)) break;
  }
  return { text, hash: h };
}

// Замер скорости: считает успешные публикации и время, пока не набежит заданное число реклам
async function benchTick(res, ms, dry) {
  if (dry || res.status !== 'ok') return;
  const rt = await getRuntime(); const b = rt.bench;
  if (!b || !b.startedAt || b.finishedAt) return;
  const nb = { ...b, count: b.count + 1, workMs: b.workMs + ms };
  if (nb.count >= b.target) nb.finishedAt = Date.now();
  await patchRuntime({ bench: nb });
}

async function runJob(job, { dry = false } = {}) {
  const cfg = await getConfig();
  const hist = await getHistory();
  const host = hostOf(job.url);
  let rendered;
  try { rendered = renderFor(cfg, job, hist); }
  catch (e) {
    await addLog(`[!!!] ${job.forum}: ${e.message}`, 'bad');
    await addHistory({ ts: Date.now(), jobId: job.id, forum: job.forum, host, thread: job.thread, status: 'error', error: e.message });
    return { status: 'error' };
  }
  const log = (t, l) => addLog(t, l);
  const t0 = Date.now();
  const res = await executeJob(job, rendered.text, cfg, { dry, log });
  const ms = Date.now() - t0;
  await addHistory({
    ts: Date.now(), jobId: job.id, forum: job.forum, host, thread: job.thread,
    status: res.status, postUrl: res.postUrl || null, error: res.error || null, hash: rendered.hash, ms,
  });
  await benchTick(res, ms, dry);
  const s = cfg.settings;
  const rt = await getRuntime();
  const now = Date.now();
  const delay = (s.delayForumMin + Math.random() * Math.max(0, s.delayForumMax - s.delayForumMin)) * 1000;
  const patch = {};
  if (res.status !== 'dry_run' && res.status !== 'skipped_last_own') patch.nextAllowed = { ...rt.nextAllowed, [host]: now + delay };
  if (res.status === 'captcha' || res.status === 'login_failed') {
    patch.blockedUntil = { ...rt.blockedUntil, [host]: now + s.failurePauseHours * 3600 * 1000 };
  }
  await patchRuntime(patch);
  const tag = { ok: '[OK ]', dry_run: '[DRY]' }[res.status] || '[!!!]';
  await addLog(`${tag} ${job.forum} | ${job.thread} | ${res.status} ${res.postUrl || res.error || ''}`.trim(),
    res.status === 'ok' ? 'ok' : res.status === 'dry_run' ? 'info' : 'bad');
  if (res.status === 'login_failed') {
    await addLog(`Войдите на форум «${job.forum}» в этом Chrome — расширение использует вашу сессию.`, 'warn');
    if (cfg.settings.notify) chrome.notifications.create({ type: 'basic', iconUrl: 'icons/128.png', title: 'Нужен вход на форум', message: `Войдите на «${job.forum}» в Chrome.` });
  }
  return res;
}

// src: 'manual' — прогон кнопкой, 'auto' — по расписанию, 'one' — один партнёр
async function runExchange(partner, { dry = false, prepP = null, ourTab = null, src = 'manual' } = {}) {
  const cfg = await getConfig();
  const host = hostOf(partner.url);
  const rt0 = await getRuntime();
  const ourHost = hostOf(cfg.exchange.our.url);
  let waited = 0;   // сколько стояли на паузах (в «работу бота» не входит)
  const hooks = {
    // пауза между постами на одном форуме (чтобы не словить флуд-контроль)
    before: async (h) => {
      const r = await getRuntime();
      const w = (r.nextAllowed[h] || 0) - Date.now();
      if (w > 0 && w < 12 * 60 * 1000) { await addLog(`Жду паузу на ${h}: ${Math.ceil(w / 1000)} с…`); await sleep(w + 500); waited += w + 500; }
    },
    after: async (h) => {
      const r = await getRuntime();
      const s = cfg.settings;
      if (h === ourHost) {   // наш форум: короткая адаптивная пауза, при успехе потихоньку уменьшается до минимума
        const lo = Math.max(1, Number(s.ourPauseMin) || 20);
        const cur = Math.max(lo, Number(r.ourPauseSec) || lo);
        const d = cur * (0.9 + Math.random() * 0.2) * 1000;
        await patchRuntime({ nextAllowed: { ...r.nextAllowed, [h]: Date.now() + d }, ourPauseSec: Math.max(lo, cur - 2) });
        return;
      }
      const d = (s.delayForumMin + Math.random() * Math.max(0, s.delayForumMax - s.delayForumMin)) * 1000;
      await patchRuntime({ nextAllowed: { ...r.nextAllowed, [h]: Date.now() + d } });
    },
    // форум сказал «пишите реже»: увеличиваем паузу (но не выше максимума)
    flood: async (h) => {
      const r = await getRuntime(); const s = cfg.settings;
      const lo = Math.max(1, Number(s.ourPauseMin) || 20); const hi = Math.max(lo, Number(s.ourPauseMax) || 180);
      const next = Math.min(hi, Math.round(Math.max(lo, Number(r.ourPauseSec) || lo) * 1.5 + 5));
      await addLog(`Пауза на нашем форуме: ${next} с.`, 'warn');
      await patchRuntime({ ourPauseSec: next, nextAllowed: { ...r.nextAllowed, [h]: Date.now() + next * 1000 } });
    },
  };
  const state = (rt0.exchangeState || {})[partner.id], discovered = (rt0.discovered || {})[partner.id] || cloudThreadFor(rt0, partner.url);
  let res; let t0 = Date.now(); let prepMs = 0;
  if (prepP) {
    const prep = await prepP;
    t0 = Date.now();
    if (prep.status !== 'ready') res = { status: prep.status, error: prep.error, extra: prep.extra };
    else { prepMs = prep.prepMs || 0; res = await publishExchange(prep, partner, cfg, { dry, log: (t, l) => addLog(t, l), hooks, ourTab }); }
  } else {
    res = await executeExchange(partner, cfg, { dry, log: (t, l) => addLog(t, l), hooks, state, discovered, adCache: rt0.adCache });
  }
  const workMs = Math.max(0, Date.now() - t0 - waited) + prepMs;
  const rt = await getRuntime();
  const patch = {};
  const ex = res.extra || {};
  if (ex.discoveredThread) patch.discovered = { ...(rt.discovered || {}), [partner.id]: ex.discoveredThread };
  if (ex.adFresh) patch.adCache = { ...(rt.adCache || {}), [partner.id]: { ...ex.adFresh, ts: Date.now() } };
  const st = { ...(rt.exchangeState || {}) };
  if (!dry) {
    if (res.status === 'ok') delete st[partner.id];
    else if (ex.ourPostUrl) st[partner.id] = { ourPostUrl: ex.ourPostUrl, ts: Date.now() };
    patch.exchangeState = st;
  }
  if (res.status === 'captcha' || res.status === 'login_failed') {
    patch.blockedUntil = { ...rt.blockedUntil, [host]: Date.now() + cfg.settings.failurePauseHours * 3600 * 1000 };
  }
  {   // пометка «пропускать»: нет PR-входа, нет темы, тема заполнена/закрыта и т. п.
    const flags = { ...(rt.partnerFlags || {}) }; const fl = flagFor(res);
    if (res.status === 'ok') delete flags[partner.id];
    else if (fl) flags[partner.id] = { code: fl.code, label: fl.label, ts: Date.now(), until: Date.now() + fl.hours * 3600e3, host };
    patch.partnerFlags = flags;
    if (fl) await addLog(`    «${partner.name}» помечен: ${fl.label}; пропускаю до ${new Date(Date.now() + fl.hours * 3600e3).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`, 'warn');
    // форум для взаимопиара не годится: убираем из партнёров и помечаем в каталоге
    if (fl && REMOVE_CODES.has(fl.code) && cfg.settings.autoRemoveBad !== false) {
      const c2 = await getConfig(); const before = c2.exchange.partners.length;
      const gone = c2.exchange.partners.find((x) => x.id === partner.id);
      c2.exchange.partners = c2.exchange.partners.filter((x) => x.id !== partner.id);
      if (c2.exchange.partners.length < before) {
        await setConfig(c2);
        patch.unfit = { ...(rt.unfit || {}), [host]: { code: fl.code, label: fl.label, reason: String(res.error || '').slice(0, 220), name: partner.name, ts: Date.now(), partner: gone } };
        delete flags[partner.id];
        await addLog(`    «${partner.name}» убран из партнёров: ${fl.label}. В каталоге он помечен как неподходящий.`, 'warn');
      }
    }
  }
  // тема в карточке устарела, а бот сам нашёл рабочую — записываем её в карточку, чтобы не начинать каждый раз со старой
  if (res.status === 'ok' && !dry && ex.discoveredThread && partner.adThread && ex.discoveredThread !== partner.adThread) {
    const c3 = await getConfig(); const p3 = c3.exchange.partners.find((x) => x.id === partner.id);
    if (p3 && p3.adThread !== ex.discoveredThread) { p3.adThread = ex.discoveredThread; await setConfig(c3); await addLog(`    «${partner.name}»: тема в карточке устарела — записала новую: ${ex.discoveredThread}`); }
  }
  if (Object.keys(patch).length) await patchRuntime(patch);
  await addHistory({
    ts: Date.now(), kind: 'exchange', jobId: partner.id, forum: partner.name, host, thread: ex.partnerThread || partner.adThread || '', threadTitle: ex.partnerTitle || '',
    status: res.status, postUrl: res.postUrl || null, ourPostUrl: ex.ourPostUrl || null, ourHost: hostOf(cfg.exchange.our.url || ''), error: res.error || null, stage: ex.stage || null, ms: workMs,
    src, ad: ex.ad || null, adNo: ex.adNo || null, adOf: ex.adOf || null,
  });
  if (!dry) { const f = flagFor(res); queueExchange({ status: res.status, host, src, ms: workMs, flag: f, error: res.error }).catch(() => {}); }
  await benchTick(res, workMs, dry);
  const tag = { ok: '[OK ]', dry_run: '[DRY]' }[res.status] || '[!!!]';
  await addLog(`${tag} Обмен с «${partner.name}»: ${res.status}${res.status === 'ok' && ex.partnerTitle ? ' · тема «' + ex.partnerTitle + '»' : ''}${res.postUrl ? ' ' + res.postUrl : ''}${res.error ? ' ' + res.error : ''}`,
    res.status === 'ok' ? 'ok' : res.status === 'dry_run' ? 'info' : 'bad');
  if (dry && res.extra?.message) await addLog('Пробное сообщение для партнёра:\n' + res.extra.message, 'info');
  if (res.status === 'login_failed' && cfg.settings.notify)
    chrome.notifications.create({ type: 'basic', iconUrl: 'icons/128.png', title: 'Нужен вход PR-аккаунтом', message: res.error || '' });
  return res;
}

async function withLock(fn) {
  if (busy) return false;
  const rt = await getRuntime();
  if (rt.busyUntil > Date.now()) return false;
  busy = true;
  await patchRuntime({ busyUntil: Date.now() + 8 * 60 * 1000 });
  try { await fn(); } finally { busy = false; await patchRuntime({ busyUntil: 0 }); }
  return true;
}

async function tick() {
  await refreshNoPr();
  const rt = await getRuntime();
  if (!rt.enabled || busy) return;
  await checkAccess(15 * 60e3);
  if (!(await cloudGate(async () => {}))) {   // доступ отключён в кабинете: по расписанию молча не работаем
    const em = await emailState();   // но про почту напоминаем в журнале (не чаще раза в 6 часов)
    if (em.need && em.blocked && Date.now() - (rt.emailLogTs || 0) > 6 * 3600e3) {
      await patchRuntime({ emailLogTs: Date.now() });
      await addLog('Бот не запущен — привяжите почту: «Настройки» → «Ещё» → «Аккаунт».', 'bad');
    }
    return;
  }
  await withLock(async () => {
    const cfg = await getConfig();
    const hist = await getHistory();
    const rt2 = await getRuntime();
    const now = Date.now();
    const p = pickExchange(cfg, hist, rt2, now);
    if (p) { await runExchange(p, { src: 'auto' }); return; }
    const job = pickJob(cfg, hist, rt2, now);
    if (job) await runJob(job);
  });
}

// Ручной запуск: обрабатывает всё, что «созрело», игнорируя активные часы.
// Нажатие кнопки запуска: сразу попадает в журнал кабинета, потом дописывается, чем кончилось (out заполняют runNow и runOne)
async function pressed(action, info, fn) {
  const pr = await press(action, info).catch(() => null);
  const out = { progress: (p) => { if (pr) pr.update(p).catch(() => {}); } };
  try { await fn(out); }
  catch (e) { out.outcome = 'error'; out.reason = String(e?.message || e); await addLog('Сбой запуска: ' + out.reason, 'bad'); }
  finally { const { progress, ...res } = out; if (pr) await pr.end(res).catch(() => {}); }
}
async function jobHost(msg) {
  const c = await getConfig(); const x = msg.kind === 'exchange' ? (c.exchange.partners || []).find((p) => p.id === msg.jobId) : (c.jobs || []).find((j) => j.id === msg.jobId);
  return x ? hostOf(x.url || x.thread || '') || null : null;
}

// Доступ проверяем у кабинета, а не по памяти. Если вошли, но почта не привязалась к установке, привязываем ещё раз
async function checkAccess(maxAge) {
  try {
    await cloudFresh(maxAge); const r = await getRuntime();
    if (r.cloudAuth && r.cloudAuth.access && r.cloud && r.cloud.linked === false && Date.now() - lastLink > 60e3) { lastLink = Date.now(); await linkInstall(); }
  } catch { /* решит cloudGate */ }
}
let lastLink = 0;

async function runNow({ dry, scope = 'all', count = 0, out = {} }) {
  await refreshNoPr();
  count = Math.max(0, Math.floor(Number(count) || 0));
  await cloudTick(true); await checkAccess(60e3);
  if (!(await cloudGate())) { out.outcome = 'blocked'; out.reason = (await cloudAllowed()).why; return; }
  const runStart = Date.now();
  const started = await withLock(async () => {
    stopRequested = false;
    await addLog((dry ? '— Пробный прогон (ничего не отправляется) —' : '— Публикация сейчас —') + (count ? ` Нужно обменов: ${count}.` : ''));
    const tried = new Set();
    let n = 0, okN = 0, badN = 0, denied = '';
    if (scope !== 'jobs') {   // ход прогона для журнала: сколько нужно, сколько сделано
      const c0 = await getConfig(), h0 = await getHistory(), r0 = await getRuntime(), t0 = Date.now();
      // кто пойдёт в прогон, а кто нет и почему — пишем в журнал, чтобы число было понятно
      const why = {}; let due = 0;
      for (const p of (c0.exchange.partners || [])) {
        const fl = activeFlag(r0, p.id, t0);
        const r = fl ? 'помечен «' + fl.label + '»' : (!dry && (r0.blockedUntil || {})[hostOf(p.url)] > t0) ? 'на паузе (капча или антифлуд)' : dueExchange(c0, p, h0, t0, 0, { ignoreDaily: count > 0, ignorePauses: dry });
        if (r === null) due++; else why[r] = (why[r] || 0) + 1;
      }
      const tot = (c0.exchange.partners || []).length;
      if (due < tot) await addLog(`Партнёров ${tot}, в прогон идут ${due}. Не идут: ` + Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} — ${v}`).join('; ') + '. Пометки можно снять кнопкой «Вернуть всех в работу» во вкладке «Партнёры».');
      await patchRuntime({ run: { active: true, dry: !!dry, startedAt: t0, target: count ? Math.min(count, due) : Math.min(due, c0.settings.maxExchangesPerDay || due), want: count || 0, due, ok: 0, bad: 0, current: '' } });
    }
    const runUpd = async (p) => { const r = await getRuntime(); if (r.run) await patchRuntime({ run: { ...r.run, ...p } }); };   // okN - сколько обменов этого прогона удалось (для «сделать N штук»)
    // конвейер обменов: пока идёт пауза/публикация, следующие партнёры уже ищут тему, копируют код и проверяют вход
    const pipe = []; let ourTab = null;
    const startPrep = async (p, cfg, rt) => {
      const prepP = prepareExchange(p, cfg, {
        dry, log: (t, l) => addLog(t, l),
        state: (rt.exchangeState || {})[p.id], discovered: (rt.discovered || {})[p.id] || cloudThreadFor(rt, p.url), adCache: rt.adCache,
      }).catch((e) => ({ status: 'error', error: String(e?.message || e), extra: {} }));
      pipe.push({ p, prepP });
    };
    const dropPipe = async () => {
      while (pipe.length) { const it = pipe.shift(); try { const pr = await it.prepP; if (pr.status === 'ready') await pr.tp.close(); } catch {} }
      if (ourTab) { try { await ourTab.close(); } catch {} ourTab = null; }
    };
    try {
    for (let i = 0; i < 2000 && !stopRequested; i++) {
      await checkAccess(5 * 60e3); const acc = await cloudAllowed();   // отключили посреди прогона — останавливаемся
      if (!acc.ok) { denied = acc.why; await addLog(`Прогон остановлен — ${acc.why}.`, 'bad'); break; }
      const cfg = await getConfig();
      const hist = await getHistory();
      const rt = await getRuntime();
      const now = Date.now();
      const rtx = dry ? { ...rt, nextAllowed: {}, blockedUntil: {} } : rt;
      if (scope !== 'jobs') {
        let ahead = Math.max(0, Math.min(4, Number(cfg.settings.prefetch ?? 2)));
        if (cfg.settings.captchaMode === 'wait') ahead = Math.min(ahead, 1);   // чтобы не звать вас к нескольким капчам сразу
        while (pipe.length < ahead + 1) {
          if (count && okN + pipe.length >= count) break;
          const p = pickExchange(cfg, hist, rtx, now, { ignoreHours: true, exclude: tried, pending: pipe.length, ignoreDaily: count > 0, ignorePauses: !!dry });
          if (!p) break;
          tried.add(p.id); await startPrep(p, cfg, rt);
        }
        if (pipe.length) {
          const it = pipe.shift();
          if (!ourTab) { ourTab = new Tabber(cfg.settings.navTimeoutSec * 1000, cfg.settings.lightMode !== false); await ourTab.init(); }
          await runUpd({ current: it.p.name });
          const rr = await runExchange(it.p, { dry, prepP: it.prepP, ourTab }); n++;
          if (rr && (rr.status === 'ok' || rr.status === 'dry_run')) okN++; else badN++;
          await runUpd({ ok: okN, bad: badN, current: '' }); if (out.progress) out.progress({ ok: okN, bad: badN });
          await sleep(300 + Math.random() * 700); continue;
        }
      }
      const job = scope === 'exchange' ? null : pickJob(cfg, hist, rtx, now, { ignoreHours: true, exclude: tried });
      if (!job) {
        // есть «созревшие» темы, но форум ещё на паузе между постами - подождём (до 10 минут)
        const w = dry ? null : nextWait(cfg, hist, rt, now, tried);
        if (w !== null && w <= 10 * 60 * 1000) {
          await addLog(`Жду паузу между постами на форуме: ${Math.ceil(w / 1000)} с…`);
          await sleep(w + 1000);
          continue;
        }
        break;
      }
      tried.add(job.id);
      await runJob(job, { dry });
      n++;
      await sleep(1500 + Math.random() * 2500);
    }
    } finally { await dropPipe(); await runUpd({ active: false, current: '', endedAt: Date.now() }); }
    try {   // итоги прогона — в админ-кабинет (без логинов, паролей и текстов)
      const hh = (await getHistory()).filter((e) => e.kind === 'exchange' && e.ts >= runStart);
      const fails = hh.filter((e) => !['ok', 'dry_run'].includes(e.status)).map((e) => { const f = flagFor(e); return { host: e.host, code: f ? f.code : e.status, label: f ? f.label : cleanReason(e.error || e.status).slice(0, 120) }; });
      cloudReport({ dry, ok: okN, bad: badN, ms: Date.now() - runStart, partners: ((await getConfig()).exchange.partners || []).length, failures: fails });
      // общая карта тем: где реклама работает (тема) и где её нет совсем
      const PERM = new Set(['no_pr', 'no_thread', 'hidden', 'unsupported']);
      const topics = [];
      for (const e of hh) {
        if ((e.status === 'ok' || e.status === 'dry_run') && e.thread) topics.push({ host: e.host, ok: true, thread: e.thread, title: e.threadTitle || null });
        else { const f = flagFor(e); if (f && PERM.has(f.code)) topics.push({ host: e.host, ok: false, code: f.code, label: f.label }); }
      }
      cloudTopicsReport(topics);
    } catch {}
    out.outcome = denied ? 'blocked' : stopRequested ? 'stopped' : n ? 'done' : 'nothing'; if (denied) out.reason = denied; out.ok = okN; out.bad = badN;
    await addLog(stopRequested ? 'Остановлено.' : `Готово. Обработано тем: ${n}${count ? `, удачных обменов: ${okN} из ${count}` : ''}. Остальное опубликуется по расписанию.`);
    if (n === 0 && !stopRequested && !denied && scope !== 'jobs') {
      // ничего не запустилось: объясняем почему, а не молчим
      try {
        const cfg = await getConfig(), hist = await getHistory(), rt = await getRuntime(), now = Date.now();
        const ps = cfg.exchange.partners || [];
        if (!ps.length) out.reason = 'нет партнёров';
        if (!ps.length) await addLog('Партнёров нет: добавьте их во вкладке «Партнёры» или в «Каталоге форумов».', 'warn');
        else {
          const by = {};
          for (const p of ps) {
            const blocked = (rt.blockedUntil || {})[hostOf(p.url)] > now;
            const fl = activeFlag(rt, p.id, now); if (fl) { by['пропускается: ' + fl.label] = (by['пропускается: ' + fl.label] || 0) + 1; continue; }
            const r = dry ? dueExchange(cfg, p, hist, now, 0, { ignoreDaily: count > 0, ignorePauses: true }) : (blocked ? 'на паузе (капча или антифлуд)' : dueExchange(cfg, p, hist, now, 0, { ignoreDaily: count > 0 }));
            if (r) by[r] = (by[r] || 0) + 1;
          }
          const lim = cfg.settings.maxExchangesPerDay || 0;
          const line = Object.entries(by).map(([k, v]) => `${v} — ${k}`).join('; ');
          out.reason = `партнёров ${ps.length}: ${line || 'причина неясна'}`;
          await addLog(`Обмены не запущены. Партнёров ${ps.length}: ${line || 'причина неясна'}.` + (by['дневной лимит обменов'] ? ` Лимит обменов в сутки сейчас ${lim}: поднимите его в «Ещё» → «Обмены с партнёрами».` : ''), 'warn');
        }
      } catch {}
    }
  });
  if (!started) { out.outcome = 'busy'; await addLog('Уже идёт другая задача, подождите.', 'warn'); }
}

async function runOne(jobId, { dry, kind, out = {} }) {
  await checkAccess(0);
  if (!(await cloudGate())) { out.outcome = 'blocked'; out.reason = (await cloudAllowed()).why; return; }
  out.outcome = 'nothing';
  const started = await withLock(async () => {
    const cfg = await getConfig();
    if (kind === 'exchange') {
      const p = cfg.exchange.partners.find((x) => x.id === jobId);
      if (!p) return;
      await addLog(`— ${dry ? 'Проба обмена' : 'Обмен'}: ${p.name} —`);
      await refreshNoPr();
      if (isNoPr(p.url)) { await addLog(`«${p.name}» отмечен в каталоге как «не для пиара»: рекламы там нет, бот его не трогает.`, 'warn'); out.reason = 'форум «не для пиара»'; return; }
      const r = await runExchange(p, { dry, src: 'one' }); const good = !!r && (r.status === 'ok' || r.status === 'dry_run');
      out.outcome = 'done'; out.ok = good ? 1 : 0; out.bad = good ? 0 : 1;
      if (!good && r) { const f = flagFor(r); out.reason = f ? f.label : r.error || r.status; }
      return;
    }
    const job = cfg.jobs.find((j) => j.id === jobId);
    if (!job) return;
    await addLog(`— ${dry ? 'Проба' : 'Публикация'}: ${job.forum} —`);
    await runJob(job, { dry }); out.outcome = 'done';
  });
  if (!started) { out.outcome = 'busy'; await addLog('Уже идёт другая задача, подождите.', 'warn'); }
}

async function status() {
  await refreshNoPr();
  const cfg = await getConfig();
  const hist = await getHistory();
  const rt = await getRuntime();
  const now = Date.now();
  const d0 = dayStart(now, cfg.settings.timezone);
  const todayOk = hist.filter((e) => e.status === 'ok' && e.ts >= d0).length;
  const due = cfg.jobs.filter((j) => dueReason(cfg, j, hist, now) === null).length +
    (cfg.exchange.partners || []).filter((p) => dueExchange(cfg, p, hist, now) === null).length;
  return {
    enabled: rt.enabled, busy: busy || rt.busyUntil > now, todayOk, due, jobs: cfg.jobs.length + (cfg.exchange.partners || []).length,
    activeNow: inActiveHours(now, cfg.settings), hours: cfg.settings.activeHours,
    email: await emailState(),
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'toggle': {
        await patchRuntime({ enabled: !!msg.enabled });
        await setBadge(!!msg.enabled);
        await addLog(msg.enabled ? 'Работа по расписанию ВКЛЮЧЕНА (Chrome должен быть открыт).' : 'Работа по расписанию выключена.');
        press(msg.enabled ? 'on' : 'off', { outcome: 'done' }).catch(() => {});
        if (msg.enabled) tick();
        sendResponse(await status());
        break;
      }
      case 'checkUpdate': sendResponse(await checkUpdate({ install: !!msg.install })); break;
      case 'helperPing': sendResponse(await native({ cmd: 'ping' })); break;
      case 'unflag': { const r = await getRuntime(); const f = { ...(r.partnerFlags || {}) }; if (msg.all) for (const k of Object.keys(f)) delete f[k]; else delete f[msg.id]; await patchRuntime({ partnerFlags: f }); sendResponse({ ok: true }); break; }
      case 'runNow': pressed('run', { dry: !!msg.dry, want: Math.floor(Number(msg.count) || 0) }, (out) => runNow({ dry: !!msg.dry, scope: msg.scope || 'all', count: msg.count || 0, out })); sendResponse({ started: true }); break;
      case 'runJob': pressed('one', { dry: !!msg.dry, target: await jobHost(msg) }, (out) => runOne(msg.jobId, { dry: !!msg.dry, kind: msg.kind, out })); sendResponse({ started: true }); break;
      case 'pressCancel': press(msg.action === 'one' ? 'one' : 'run', { want: Math.floor(Number(msg.want) || 0), target: msg.action === 'one' ? await jobHost(msg) : null, outcome: 'cancelled' }).catch(() => {}); sendResponse({ ok: true }); break;   // нажали кнопку, но в вопросе выбрали «Отмена»
      case 'stop': stopRequested = true; press('stop', { outcome: 'done' }).catch(() => {}); sendResponse({ ok: true }); break;
      case 'clearBlocks': await patchRuntime({ blockedUntil: {}, nextAllowed: {} }); await addLog('Паузы по форумам сброшены.'); sendResponse({ ok: true }); break;
      case 'status': sendResponse(await status()); break;
      case 'resetLimits': {   // «Обнулить лимиты»: дневной счётчик, повтор у партнёра и паузы после ошибок начинаются заново
        const c = await getConfig();
        if (!c.settings.allowReset) { sendResponse({ ok: false, error: 'обнулять лимиты может только администратор (в кабинете)' }); break; }
        await patchRuntime({ limitResetAt: Date.now(), blockedUntil: {} });
        await addLog('Лимиты обнулены: дневной счётчик, повтор у партнёров и паузы после ошибок начинаются заново. Правило «одна реклама на форум в день» остаётся.', 'ok');
        sendResponse({ ok: true }); break;
      }
      case 'cloudPing': sendResponse(await cloudPing()); break;
      case 'scoutNow': sendResponse(await scoutRun({ isBusy: () => busy, force: true })); break;
      default: sendResponse({ error: 'unknown' });
    }
  })();
  return true;
});
