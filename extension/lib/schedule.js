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
  const R = Number(s._resetAt) || 0; if (R) hist = hist.filter((e) => e.ts > R);   // после «Обнулить лимиты» прошлое не считается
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
// День, с которого партнёр снова доступен по «повтору у партнёра» (null — уже доступен)
export function repeatReadyAt(s, lastOk) {
  const days = Math.max(0, Number(s.exchangeRepeatDays) || 0);
  if (!lastOk || !days) return null;
  if (Number(s.rollingRepeat) === 1) return lastOk + days * 24 * H;          // полными сутками от последнего обмена
  const d = dayStart(lastOk, s.timezone);                                     // календарными днями: с полуночи N-го дня
  let t = d + days * 24 * H; t = dayStart(t + 3 * H, s.timezone);             // поправка на переход летнего/зимнего времени
  return t;
}
const fmtDay = (ts, tz) => new Date(ts).toLocaleString('ru-RU', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function dueExchange(cfg, partner, hist, now, pending = 0, { ignoreDaily = false, ignorePauses = false } = {}) {
  const s = cfg.settings;
  const host = hostOf(partner.url);
  if (isNoPr(partner.url)) return 'не для пиара (пометка в каталоге)';
  // обмены считаем отдельно для каждого «нашего форума»: реклама форума А у партнёра не мешает рекламе форума Б
  const ourHost = hostOf((cfg.exchange && cfg.exchange.our && cfg.exchange.our.url) || '');
  const ourOf = (e) => e.ourHost || (e.ourPostUrl ? hostOf(e.ourPostUrl) : '');
  const sameOur = (e) => { const o = ourOf(e); return !o || !ourHost || o === ourHost; };
  const exAll = hist.filter((e) => e.kind === 'exchange' && sameOur(e));
  // «Обнулить лимиты»: обмены и ошибки до этого момента не считаются для дневного лимита, повтора и пауз
  const R = Number(s._resetAt) || 0;
  const ex = R ? exAll.filter((e) => e.ts > R) : exAll;
  // история партнёра — по адресу форума, а не по ID записи: удаление и повторное добавление партнёра ничего не сбрасывает
  const mine = ex.filter((e) => e.jobId === partner.id || (host && e.host === host));
  const lastOk = mine.reduce((m, e) => (e.status === 'ok' && e.ts > m ? e.ts : m), 0);
  // повтор у партнёра (задаёт админ): по календарным дням (по умолчанию) или полными сутками
  const ready = repeatReadyAt(s, lastOk);
  if (ready && now < ready) return `ещё не созрел (снова можно с ${fmtDay(ready, s.timezone)})`;
  if (!ignorePauses) {
    const pauses = [['flood', s.floodPauseMin * 60000], ['error', s.failurePauseHours * H],
      ['captcha', s.failurePauseHours * H], ['login_failed', s.failurePauseHours * H], ['closed', s.closedPauseHours * H]];
    for (const [st, p] of pauses) {
      const t = mine.reduce((m, e) => (e.status === st && e.ts > m ? e.ts : m), 0);
      if (t && now - t < p && t > lastOk) return `пауза после ${st}`;
    }
  }
  const d0 = dayStart(now, s.timezone);
  // на одном форуме (любой партнёр с этим адресом) — не больше N реклам за календарный день (по умолчанию 1).
  // Это правило защищает форумы партнёров и обнулением не снимается.
  const perForum = s.exchangePerForumPerDay === undefined || s.exchangePerForumPerDay === null ? 1 : Math.max(0, Number(s.exchangePerForumPerDay) || 0);
  if (perForum > 0 && exAll.filter((e) => e.status === 'ok' && e.ts >= d0 && e.host === host).length >= perForum) return perForum === 1 ? 'сегодня здесь уже была реклама' : `сегодня здесь уже ${perForum} реклам(ы)`;
  const today = ex.filter((e) => e.status === 'ok' && e.ts >= d0).length;
  if (!ignoreDaily && s.maxExchangesPerDay > 0 && today + pending >= s.maxExchangesPerDay) return 'дневной лимит обменов';
  return null;
}

// Сводка для окна расширения: действующие лимиты и сколько уже сделано сегодня
export function limitSummary(cfg, hist, now) {
  const s = cfg.settings; const d0 = dayStart(now, s.timezone); const R = Number(s._resetAt) || 0;
  const ourHost = hostOf((cfg.exchange && cfg.exchange.our && cfg.exchange.our.url) || '');
  const ex = hist.filter((e) => e.kind === 'exchange' && (!ourHost || !e.ourHost || e.ourHost === ourHost));
  return {
    perDay: Number(s.maxExchangesPerDay) || 0,
    today: ex.filter((e) => e.status === 'ok' && e.ts >= d0 && e.ts > R).length,
    todayAll: ex.filter((e) => e.status === 'ok' && e.ts >= d0).length,
    repeatDays: Math.max(0, Number(s.exchangeRepeatDays) || 0), rolling: Number(s.rollingRepeat) === 1,
    perForum: s.exchangePerForumPerDay === undefined || s.exchangePerForumPerDay === null ? 1 : Math.max(0, Number(s.exchangePerForumPerDay) || 0),
    failH: s.failurePauseHours, closedH: s.closedPauseHours, floodM: s.floodPauseMin,
    resetAt: R, allowReset: !!s.allowReset,
  };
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
