export const DEFAULT_TEMPLATE = `[align=center][url={{project_url}}][img]{{banner}}[/img][/url][/align]
[b]{{project}}[/b] — {ролевая|ролевой проект|игра} в жанре [i]{{genre}}[/i].
{Мы ищем|Нам нужны|Ждём} {{need}} персонажей, {есть|в наличии|открыты} {квесты|сюжетные линии|эпизоды} и {дружная команда|активные игроки|уютная атмосфера}.
{Взаимопиар|Партнёрство|Обмен баннерами} {обязателен|приветствуется} — {пишите|стучитесь|заходите} {в ЛС|в гостевую}!
[url={{project_url}}]{Заходи к нам|Присоединяйся|Смотри подробности}[/url]`;

export const DEFAULT_REPLY = `{{our_ad}}

[b]Ваша реклама у нас:[/b] [url={{partner_ad_link}}]{{partner_ad_link}}[/url]`;

export const DEFAULT_CONFIG = {
  settings: {
    timezone: 'Europe/Moscow',
    activeHours: [10, 23],
    maxPerDay: 0,            // 0 = без ограничения; лимиты задаёт админ в кабинете
    maxPerForum: 0,
    maxPerThread: 0,
    delayForumMin: 120,      // сек, пауза между постами на одном форуме
    delayForumMax: 300,
    skipIfLastOwn: true,
    lastOwnRecheckMin: 60,
    floodPauseMin: 30,
    failurePauseHours: 12,
    closedPauseHours: 168,
    maxConsecutiveFailures: 3,
    captchaMode: 'wait',     // wait - ждать, пока вы решите капчу; skip - пропустить форум
    captchaWaitSec: 240,
    navTimeoutSec: 45,
    notify: true,
    ourPauseMin: 20,         // сек, пауза между публикациями на НАШЕМ форуме (растёт при флуд-контроле)
    ourPauseMax: 180,
    prefetch: 2,             // сколько партнёров готовить заранее, пока идёт пауза
    adCacheHours: 24,        // сколько помнить код рекламы партнёра (0 - читать каждый раз)
    maxExchangesPerDay: 0,
    exchangeRepeatDays: 1,
    fastSend: true,          // читать и публиковать без вкладок, когда форум позволяет   // через сколько дней снова рекламироваться у того же партнёра (задаёт админ)   // сколько обменов (партнёров) делать в сутки
    prLoginText: 'pr[\\s._-]*вход|пр[\\s._-]*вход|пиар[\\s._-]*вход|вход[\\s._-]*(для|как|под)?[\\s._-]*(pr|пр|пиар)|pr[\\s._-]*(login|sign)|пиар[\\s._-]*аккаунт',
    autoUpdate: true,
    autoRemoveBad: true,      // убирать из партнёров форумы, где нет PR-аккаунта, тема закрыта, форум закрыт/на профилактике         // сам ставить новые версии с GitHub (нужен помощник обновлений)
    lightMode: true,          // не грузить картинки/видео/шрифты во вкладке бота: быстрее и легче
    verifyNick: true,        // перед публикацией проверять, что вошли PR-аккаунтом, а не личным
  },
  variables: {
    project: 'Название вашей ролевой',
    project_url: 'https://myproject.rusff.me',
    genre: '{фэнтези|постапокалипсис|мистика}',
    banner: 'https://example.com/banner.png',
    need: 'любых',
  },
  templates: { main: DEFAULT_TEMPLATE },
  jobs: [],
  exchange: {
    our: { name: '', url: '', engine: 'rusff', nick: '', password: '', adThread: '', adTemplate: 'main', replyTemplate: DEFAULT_REPLY },
    partners: [],
  },
};

// лимиты задаёт администратор в кабинете (общие + для установки); приходят с ext_ping
// exchangePerForumPerDay — сколько раз в календарный день можно рекламироваться на одном форуме (по умолчанию 1, 0 = без ограничения);
// rollingRepeat — 1: «повтор у партнёра» считается полными сутками (24 ч × N), 0/нет: календарными днями (новый день — с полуночи);
// allowReset — 1: пользователь может сам обнулить лимиты; resetAt / resetAllAt — время обнуления из кабинета (для установки / для всех).
const CLOUD_LIMIT_KEYS = ['maxPerDay', 'maxPerThread', 'maxExchangesPerDay', 'exchangeRepeatDays', 'exchangePerForumPerDay',
  'failurePauseHours', 'closedPauseHours', 'floodPauseMin', 'rollingRepeat', 'allowReset', 'resetAt', 'resetAllAt'];
export async function getConfig() {
  const { config, runtime } = await chrome.storage.local.get(['config', 'runtime']);
  const c = config || {};
  const cl = ((runtime || {}).cloud || {}).limits || {};
  const limits = {};
  for (const k of CLOUD_LIMIT_KEYS) if (typeof cl[k] === 'number' && cl[k] >= 0) limits[k] = cl[k];
  const rt = runtime || {};
  const resetAt = Math.max(Number(rt.limitResetAt) || 0, limits.resetAt || 0, limits.resetAllAt || 0);
  return {
    settings: { ...DEFAULT_CONFIG.settings, ...(c.settings || {}), ...limits, _resetAt: resetAt, allowReset: limits.allowReset === 1 },
    variables: c.variables || { ...DEFAULT_CONFIG.variables },
    templates: c.templates && Object.keys(c.templates).length ? c.templates : { ...DEFAULT_CONFIG.templates },
    jobs: c.jobs || [],
    exchange: {
      our: { ...DEFAULT_CONFIG.exchange.our, ...((c.exchange || {}).our || {}) },
      partners: (c.exchange || {}).partners || [],
    },
  };
}
export const setConfig = (config) => chrome.storage.local.set({ config });

export async function getHistory() {
  const { history } = await chrome.storage.local.get('history');
  return history || [];
}
export async function addHistory(entry) {
  const h = await getHistory();
  h.push(entry);
  await chrome.storage.local.set({ history: h.slice(-5000) });
}

export async function getRuntime() {
  const { runtime } = await chrome.storage.local.get('runtime');
  return { enabled: false, nextAllowed: {}, blockedUntil: {}, busyUntil: 0, ...(runtime || {}) };
}
// Очередь листовок хранится в своём ключе, а не внутри «runtime»: runtime переписывают целиком десятки мест
// (паузы, прогресс, кабинет), и счётчик внутри него мог затираться чужой записью.
export async function getAdRot() {
  const { adRot, runtime } = await chrome.storage.local.get(['adRot', 'runtime']);
  return Number.isFinite(adRot) ? adRot : (Number((runtime || {}).adRotation) || 0);
}
export async function setAdRot(n) { await chrome.storage.local.set({ adRot: Math.max(0, Math.floor(Number(n) || 0)) }); }

export async function patchRuntime(patch) {
  const r = await getRuntime();
  const n = { ...r, ...patch };
  await chrome.storage.local.set({ runtime: n });
  return n;
}

export async function addLog(text, level = 'info') {
  const { log } = await chrome.storage.local.get('log');
  const l = log || [];
  l.push({ ts: Date.now(), text, level });
  await chrome.storage.local.set({ log: l.slice(-400) });
}

export const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };
