import { hostOf } from './store.js';

// Форумы «не для пиара»: остаются в каталоге, но бот их не рекламирует (встроенная пометка или из админ-кабинета)
let NOPR = new Set();
export function setNoPr(hosts) { NOPR = new Set([...(hosts || [])].map((h) => String(h).replace(/^www\./, '').toLowerCase())); }
export const isNoPr = (url) => { try { return NOPR.has(hostOf(url).replace(/^www\./, '')); } catch { return false; } };

export function tzParts(ts, tz) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { h: +p.hour % 24, m: +p.minute, s: +p.second };
}
export function dayStart(ts, tz) {
  const { h, m, s } = tzParts(ts, tz);
  return ts - ((h * 60 + m) * 60 + s) * 1000;
}
export function inActiveHours(ts, settings) {
  const h = tzParts(ts, settings.timezone).h;
  const [a, b] = settings.activeHours;
  return a <= b ? h >= a && h < b : h >= a || h < b;
}

const H = 3600 * 1000;
const lastTs = (hist, pred) => { let t = 0; for (const e of hist) if (pred(e) && e.ts > t) t = e.ts; return t; };

// null - можно публиковать сейчас, иначе причина
export function dueReason(cfg, job, hist, now, { ignorePauses = false } = {}) {
  const s = cfg.settings;
  const host = hostOf(job.url);
  const lastOk = lastTs(hist, (e) => e.jobId === job.id && e.status === 'ok');

  const pauses = [
    ['closed', s.closedPauseHours * H], ['flood', s.floodPauseMin * 60000],
    ['error', s.failurePauseHours * H],
    ['captcha', s.failurePauseHours * H], ['login_failed', s.failurePauseHours * H],
  ];
  if (!ignorePauses) for (const [st, p] of pauses) {
    const t = lastTs(hist, (e) => e.jobId === job.id && e.status === st);
    if (t && now - t < p && t > lastOk) return `пауза после ${st}`;
  }

  // серия неудач на форуме
  const forumHist = hist.filter((e) => e.host === host && e.status !== 'dry_run' && e.status !== 'skipped_last_own');
  let n = 0;
  for (let i = forumHist.length - 1; i >= 0 && n < 10; i--) {
    if (['captcha', 'login_failed', 'error'].includes(forumHist[i].status)) n++; else break;
  }
  if (n >= s.maxConsecutiveFailures) {
    const last = forumHist[forumHist.length - 1].ts;
    if (now - last < s.failurePauseHours * H) return 'форум на паузе после серии неудач';
  }

  const d0 = dayStart(now, s.timezone);
  const today = hist.filter((e) => e.status === 'ok' && e.ts >= d0);
  if (s.maxPerDay > 0 && today.length >= s.maxPerDay) return 'дневной лимит';
  if (s.maxPerThread > 0 && today.filter((e) => e.jobId === job.id).length >= s.maxPerThread) return 'дневной лимит темы';
  return null;
}

export function pickJob(cfg, hist, runtime, now, { ignoreHours = false, exclude = new Set() } = {}) {
  if (!ignoreHours && !inActiveHours(now, cfg.settings)) return null;
  const ready = cfg.jobs.filter((j) => {
    if (exclude.has(j.id)) return false;
    const host = hostOf(j.url);
    if ((runtime.nextAllowed[host] || 0) > now) return false;
    if ((runtime.blockedUntil[host] || 0) > now) return false;
    return dueReason(cfg, j, hist, now) === null;
  });
  if (!ready.length) return null;
  return ready[Math.floor(Math.random() * ready.length)];
}

// Через сколько мс освободится ближайшая «созревшая» тема, которая ждёт только паузу между постами. null - ждать нечего.
export function nextWait(cfg, hist, runtime, now, exclude = new Set()) {
  let best = null;
  for (const j of cfg.jobs) {
    if (exclude.has(j.id)) continue;
    const host = hostOf(j.url);
    if ((runtime.blockedUntil[host] || 0) > now) continue;
    if (dueReason(cfg, j, hist, now) !== null) continue;
    const w = (runtime.nextAllowed[host] || 0) - now;
    if (w > 0 && (best === null || w < best)) best = w;
  }
  return best;
}

// ---- взаимопиар ----
export function dueExchange(cfg, partner, hist, now, pending = 0, { ignoreDaily = false, ignorePauses = false } = {}) {
  const s = cfg.settings;
  const host = hostOf(partner.url);
  if (isNoPr(partner.url)) return 'не для пиара (пометка в каталоге)';
  // обмены считаем отдельно для каждого «нашего форума»: реклама форума А у партнёра не мешает рекламе форума Б
  const ourHost = hostOf((cfg.exchange && cfg.exchange.our && cfg.exchange.our.url) || '');
  const ourOf = (e) => e.ourHost || (e.ourPostUrl ? hostOf(e.ourPostUrl) : '');
  const sameOur = (e) => { const o = ourOf(e); return !o || !ourHost || o === ourHost; };
  const ex = hist.filter((e) => e.kind === 'exchange' && sameOur(e));
  // история партнёра — по адресу форума, а не по ID записи: удаление и повторное добавление партнёра ничего не сбрасывает
  const mine = ex.filter((e) => e.jobId === partner.id || (host && e.host === host));
  const lastOk = mine.reduce((m, e) => (e.status === 'ok' && e.ts > m ? e.ts : m), 0);
  // интервал повтора задаёт только админ в кабинете (0 = без интервала, действует только «раз в сутки на форум»)
  const days = Math.max(0, Number(s.exchangeRepeatDays) || 0);
  if (lastOk && days > 0 && now - lastOk < days * 24 * H) return 'ещё не созрел';
  const pauses = [['flood', s.floodPauseMin * 60000], ['error', s.failurePauseHours * H],
    ['captcha', s.failurePauseHours * H], ['login_failed', s.failurePauseHours * H], ['closed', s.closedPauseHours * H]];
  for (const [st, p] of pauses) {
    const t = mine.reduce((m, e) => (e.status === st && e.ts > m ? e.ts : m), 0);
    if (t && now - t < p && t > lastOk) return `пауза после ${st}`;
  }
  const d0 = dayStart(now, s.timezone);
  // на форуме, где сегодня уже была наша реклама (любой партнёр с этим адресом), второй раз за день не рекламируем
  if (ex.some((e) => e.status === 'ok' && e.ts >= d0 && e.host === host)) return 'сегодня здесь уже была реклама';
  const today = ex.filter((e) => e.status === 'ok' && e.ts >= d0).length;
  if (!ignoreDaily && s.maxExchangesPerDay > 0 && today + pending >= s.maxExchangesPerDay) return 'дневной лимит обменов';
  return null;
}

export function pickExchange(cfg, hist, runtime, now, { ignoreHours = false, exclude = new Set(), pending = 0, ignoreDaily = false, ignorePauses = false } = {}) {
  if (!ignoreHours && !inActiveHours(now, cfg.settings)) return null;
  const ready = (cfg.exchange.partners || []).filter((p) => {
    if (exclude.has(p.id)) return false;
    const host = hostOf(p.url);
    if ((runtime.blockedUntil[host] || 0) > now) return false;
    if (activeFlag(runtime, p.id, now)) return false;
    return dueExchange(cfg, p, hist, now, pending, { ignoreDaily, ignorePauses }) === null;
  });
  return ready.length ? ready[Math.floor(Math.random() * ready.length)] : null;
}

// Пометки «пропускать партнёра»: что именно не так с форумом и сколько часов его не трогать
export const FLAG_RULES = [
  ['unverified', 'публикация не подтверждена — проверьте тему', 7 * 24, (st, e) => /не удалось подтвердить публикацию/i.test(e)],
  ['no_pr', 'нет PR-входа', 30 * 24, (st, e) => st === 'login_failed' && /нет PR-входа|нет рабочего PR-входа|не нашёл кнопку PR-входа/i.test(e)],
  ['maintenance', 'профилактика / форум закрыт', 3 * 24, (st, e) => /профилактика или форум закрыт/i.test(e)],
  ['unsupported', 'движок не поддерживается', 30 * 24, (st, e) => /движок бот не поддерживает/i.test(e)],
  ['frozen', 'пиар приостановлен', 7 * 24, (st, e) => /пиар приостановлен|на заморозке/i.test(e)],
  ['hidden', 'разделы скрыты', 30 * 24, (st, e) => /скрыты даже от PR-аккаунта/i.test(e)],
  ['partner_topic', 'только партнёрская тема, рекламной нет', 7 * 24, (st, e) => /партнёрская, а не рекламная/i.test(e)],
  ['no_thread', 'нет темы рекламы', 30 * 24, (st, e) => /нет темы взаимной рекламы|не нашёл рекламную тему|баннерообмен/i.test(e)],
  ['thread_full', 'ждём новую тему', 24, (st, e) => /лимит сообщений/i.test(e)],
  ['no_access', 'нет прав писать', 7 * 24, (st, e) => /нет права отвечать|нет прав писать|нет поля сообщения/i.test(e)],
  ['closed', 'тема закрыта', 7 * 24, (st) => st === 'closed'],
  ['thread_gone', 'тема недоступна', 24, (st, e) => /не нашёл сообщений/i.test(e)],
  ['no_code', 'нет кода рекламы', 24, (st, e) => /нет блока «Код/i.test(e)],
  ['down', 'нет соединения (проверьте VPN)', 3, (st, e) => /таймаут|сайт не открывается/i.test(e)],
  ['captcha', 'капча', 12, (st) => st === 'captcha'],
];
export function flagFor(res) {
  if (!res || ['ok', 'dry_run', 'skipped_last_own', 'flood'].includes(res.status)) return null;
  const e = String(res.error || '');
  if (/^у нас:/i.test(e)) return null;   // проблема на нашем форуме, партнёр не виноват
  for (const [code, label, hours, fn] of FLAG_RULES) if (fn(res.status, e)) return { code, label, hours };
  return null;
}
export const activeFlag = (runtime, id, now = Date.now()) => { const f = ((runtime && runtime.partnerFlags) || {})[id]; return f && f.until > now ? f : null; };

// Пометки, после которых партнёра убираем из списка (форум для взаимопиара не годится): закрытая тема, нет PR-аккаунта,
// форум закрыт/заморожен/на профилактике, разделы скрыты, движок не поддерживается
export const REMOVE_CODES = new Set(['no_pr', 'closed', 'no_access', 'frozen', 'hidden', 'unsupported', 'maintenance', 'no_thread', 'partner_topic']);
// Форум, убранный ботом, в каталоге закрыт для добавления. Если рекламы нет совсем (нет PR-входа, нет рекламной темы, разделы
// скрыты, движок не поддерживается) — навсегда; если причина может пройти (тема закрыта, заморозка, профилактика) — на 30 дней.
const LOCK_FOREVER = new Set(['no_pr', 'no_thread', 'hidden', 'unsupported']);
export const unfitLocked = (u, now = Date.now()) => !!u && (LOCK_FOREVER.has(u.code) || now - (u.ts || 0) < 30 * 864e5);
