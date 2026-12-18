import { ENGINES, CAPTCHA_SEL, engineFor } from './engines.js';
import { probeThread, fillForm, clickSubmit, analyzeResult, readFill, syncEditors, messageLength, formExtract, lastPageHref, findOwnPost } from './pageprobe.js';
import { FetchPage, formBody } from './fetchpage.js';

// Chrome иногда не даёт менять вкладки, пока вы перетаскиваете вкладку мышью: повторяем через полсекунды
export async function tabsRetry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) { if (i < 12 && /cannot be edited right now|dragging a tab/i.test(String(e?.message || e))) { await new Promise((r) => setTimeout(r, 500)); continue; } throw e; }
  }
}
export async function sleep(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, Math.min(4000, Math.max(0, end - Date.now()))));
    await chrome.runtime.getPlatformInfo(); // держит service worker живым
  }
}

// Ждём завершения навигации во вкладке: либо видели «loading», либо URL сменился.
// Опрос + события вместе. Если Chrome выгрузил фоновую вкладку (status 'unloaded') - пинаем навигацию снова.
export function navPromise(tabId, timeoutMs, kick) {
  let sawLoading = false;
  let startUrl = null;
  let started = false, dcl = false;
  const l = (id, info) => { if (id === tabId && info.status === 'loading') sawLoading = true; };
  chrome.tabs.onUpdated.addListener(l);
  // Не ждём, пока дозагрузятся все счётчики и виджеты: страница готова, когда построен DOM (DOMContentLoaded)
  const wn = chrome.webNavigation;
  const real = (u) => /^https?:/i.test(u || '');
  const onBefore = (d) => { if (d.tabId === tabId && d.frameId === 0 && real(d.url)) started = true; };
  const onDcl = (d) => { if (d.tabId === tabId && d.frameId === 0 && started && real(d.url)) dcl = true; };
  try { wn.onBeforeNavigate.addListener(onBefore); wn.onDOMContentLoaded.addListener(onDcl); } catch {}
  const ready = chrome.tabs.get(tabId).then((t) => { startUrl = t.url || t.pendingUrl || ''; }).catch(() => {});
  const p = (async () => {
    await ready;
    const end = Date.now() + timeoutMs;
    let kicks = 0;
    try {
      while (Date.now() < end) {
        await new Promise((r) => setTimeout(r, 60));
        if (dcl) {
          // DOM построен; даём скриптам форума дорисовать меню (кнопка PR-входа, ссылки) — ждём полной загрузки, но не дольше 3 с
          const until = Date.now() + 3000;
          while (Date.now() < until) {
            const t = await chrome.tabs.get(tabId).catch(() => ({}));
            if (t.status === 'complete') break;
            await new Promise((r) => setTimeout(r, 100));
          }
          await new Promise((r) => setTimeout(r, 250));
          return;
        }
        const t = await chrome.tabs.get(tabId);
        if (t.status === 'loading') sawLoading = true;
        if (t.status === 'unloaded' && kick && kicks < 4) { kicks++; await kick(); continue; }
        if (t.status === 'complete' && (sawLoading || (t.url && t.url !== startUrl))) return;
      }
      const t = await chrome.tabs.get(tabId).catch(() => ({}));
      throw new Error(`таймаут загрузки страницы (статус: ${t.status}, адрес: ${t.url || t.pendingUrl}). Нет соединения с форумом: проверьте интернет и VPN (если форум открывается только с VPN, включите его на время прогона)`);
    } finally {
      chrome.tabs.onUpdated.removeListener(l);
      try { wn.onBeforeNavigate.removeListener(onBefore); wn.onDOMContentLoaded.removeListener(onDcl); } catch {}
    }
  })();
  p.catch(() => {});
  return { promise: p, ready };
}
export async function goto(tabId, url, timeoutMs) {
  const kick = () => tabsRetry(() => chrome.tabs.update(tabId, { url }));
  const nav = navPromise(tabId, timeoutMs, kick);
  await nav.ready;
  await tabsRetry(() => chrome.tabs.update(tabId, { url }));
  await nav.promise;
}

// Скрипт на странице. Если страница не отвечает (всплывающее окно форума alert/confirm, зависший скрипт),
// executeScript ждал бы вечно — поэтому ограничиваем время и всё это время держим service worker живым.
export const PAGE_TIMEOUT_MS = 40000;
export async function inPage(tabId, func, arg, timeoutMs = PAGE_TIMEOUT_MS, world = 'ISOLATED') {
  let done = false;
  const job = chrome.scripting.executeScript({ target: { tabId }, func, args: [arg], world }).finally(() => { done = true; });
  const end = Date.now() + timeoutMs;
  while (!done && Date.now() < end) {
    await Promise.race([job.catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
    if (!done) await chrome.runtime.getPlatformInfo();
  }
  if (!done) throw new Error(`страница не отвечает больше ${Math.round(timeoutMs / 1000)} с (вероятно, форум показал всплывающее окно или завис скрипт) — вкладку закрыла, иду дальше`);
  const [r] = await job;
  return r?.result;
}

const FLOOD = /(слишком\s+част|флуд|flood|подожд|не\s+менее\s+\d+\s+сек|минимальн[а-яёa-z0-9_]+\s+интервал|wait\s+at\s+least|too\s+soon|less\s+than\s+\d+\s+seconds)/i;
const CLOSED = /(тема\s+закрыта|закрыт[аоы]?\s+для|thread\s+is\s+closed|topic\s+closed|нет\s+прав|no\s+permission)/i;

// Лимит сообщений в теме (у rusff/mybb.ru стоит предел на число постов) — отдельная причина, не «закрыта»
const LIMIT = /(максимальн[а-яёa-z0-9_]+\s+(допустим[а-яёa-z0-9_]+\s+)?(количеств|числ)[а-яёa-z0-9_]*\s+(сообщен|постов|ответ)|(лимит|предел)[а-яёa-z0-9_]*\s+(сообщен|постов|ответ)|достигн[а-яёa-z0-9_]+\s+(максимум|лимит|предел)|тема\s+переполнен|превыш[а-яёa-z0-9_]+\s+(лимит|максимум)|maximum\s+(number\s+of\s+)?(posts|replies|messages)|post\s+limit|reached\s+the\s+(max|limit))/i;
export function whyClosed(text, { skipLimit = false } = {}) {
  const t = text || '';
  if (!skipLimit && LIMIT.test(t)) return 'в теме достигнут лимит сообщений (тема заполнена), нужна новая рекламная тема';
  if (CLOSED.test(t)) return /нет\s+прав|no\s+permission/i.test(t) && !/закрыт|closed/i.test(t)
    ? 'нет прав писать в теме (у PR-аккаунта нет доступа)' : 'тема закрыта администрацией';
  return '';
}

export function classify(res, eng) {
  if (res.captcha) return { status: 'captcha', error: 'капча после отправки' };
  if (res.error && FLOOD.test(res.error)) return { status: 'flood', error: res.error };
  if (res.error && !eng.successUrl.test(res.url) && whyClosed(res.error)) return { status: 'closed', error: whyClosed(res.error) + ' («' + res.error.slice(0, 120) + '»)' };
  if (eng.successUrl.test(res.url)) return { status: 'ok', postUrl: res.url };
  if (!res.error && !res.hasMessage) return { status: 'ok', postUrl: res.url };
  if (res.error) return { status: 'error', error: res.error };
  return { status: 'error', error: 'не удалось подтвердить публикацию, проверьте вручную: ' + res.url + (res.main ? ` (на странице: «${res.main.slice(0, 160)}»)` : '') };
}

export async function notify(cfg, title, message) {
  if (!cfg.settings.notify) return;
  try {
    await chrome.notifications.create({ type: 'basic', iconUrl: 'icons/128.png', title, message, priority: 2 });
  } catch {}
}

// Ждём, пока человек решит капчу и сам нажмёт «Отправить».
export async function waitForHuman(tabId, replyUrl, cfg, eng, label, log) {
  await unblockTab(tabId, false);
  const t = await chrome.tabs.update(tabId, { active: true });
  try { await chrome.windows.update(t.windowId, { focused: true }); } catch {}
  try {   // картинку капчи могли не загрузить в лёгком режиме: перезапрашиваем, не перезагружая страницу (текст уже вписан)
    await inPage(tabId, () => document.querySelectorAll('img').forEach((i) => { if (/captcha|confirm|code/i.test(i.src + ' ' + i.id + ' ' + i.className)) i.src = i.src.split('#')[0] + (i.src.includes('?') ? '&' : '?') + 'r=' + Date.now(); }), null);
  } catch {}
  await log(`Капча на «${label}». Решите её во вкладке и нажмите «Отправить» (жду ${cfg.settings.captchaWaitSec} с).`, 'warn');
  await notify(cfg, 'Нужна капча', `Форум «${label}»: решите капчу и нажмите «Отправить».`);
  const end = Date.now() + cfg.settings.captchaWaitSec * 1000;
  while (Date.now() < end) {
    await sleep(3000);
    let cur;
    try { cur = await chrome.tabs.get(tabId); } catch { return { status: 'captcha', error: 'вкладку закрыли до отправки' }; }
    if (cur.status === 'complete' && cur.url && cur.url !== replyUrl) {
      const res = await inPage(tabId, analyzeResult, { messageSel: eng.message, errorSel: eng.errorBox, captchaSel: CAPTCHA_SEL });
      return classify(res, eng);
    }
  }
  return { status: 'captcha', error: 'капчу не решили вовремя' };
}

// Лёгкий режим: во вкладке бота не грузим картинки, видео и шрифты (кроме сервисов капчи, чтобы её можно было решить).
const CAPTCHA_DOMAINS = ['google.com', 'gstatic.com', 'recaptcha.net', 'hcaptcha.com', 'cloudflare.com', 'cloudflarestatic.com', 'arkoselabs.com', 'yandex.ru', 'yandex.net', 'smartcaptcha.yandexcloud.net'];
const TRACKERS = ['mc.yandex.ru', 'mc.yandex.com', 'google-analytics.com', 'googletagmanager.com', 'googlesyndication.com', 'doubleclick.net', 'counter.yadro.ru', 'top-fwz1.mail.ru', 'top.mail.ru', 'vk.com', 'connect.facebook.net', 'youtube.com', 'ytimg.com', 'soundcloud.com', 'an.yandex.ru', 'yandexadexchange.net', 'adfox.ru', 'hit.ua', 'liveinternet.ru', 'static.hotjar.com'];
const blockRules = new Map(); // tabId -> ruleId
let ruleSeq = 1;
async function blockHeavy(tabId) {
  try {
    const id = (Date.now() % 1e8) * 10 + (ruleSeq++ % 10);
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [
      { id, priority: 1, action: { type: 'block' },
        condition: { tabIds: [tabId], resourceTypes: ['image', 'media', 'font', 'sub_frame', 'ping', 'websocket'], excludedRequestDomains: CAPTCHA_DOMAINS } },
      { id: id + 5e8, priority: 2, action: { type: 'block' },   // счётчики, реклама, внешние виджеты: форму они не меняют, а грузятся долго
        condition: { tabIds: [tabId], requestDomains: TRACKERS, excludedRequestDomains: ['smartcaptcha.yandexcloud.net', 'captcha.yandex.net'] } }] });
    blockRules.set(tabId, id);   // второе правило имеет id + 5e8, снимаем оба
  } catch { /* без лёгкого режима тоже работаем */ }
}
export async function unblockTab(tabId, reload = true) {
  const id = blockRules.get(tabId); if (!id) return;
  blockRules.delete(tabId);
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id, id + 5e8] }); if (reload) await chrome.tabs.reload(tabId); } catch {}
}
export async function clearBlockRules() {
  try { const rs = await chrome.declarativeNetRequest.getSessionRules(); if (rs.length) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rs.map((r) => r.id) }); } catch {}
  blockRules.clear();
}

// Одна рабочая фоновая вкладка. Chrome иногда выгружает фоновые вкладки - тогда открываем свежую и повторяем.
export class Tabber {
  constructor(navMs, light = true) { this.navMs = navMs; this.light = light; this.id = null; this.loads = 0; }
  async init() { await this._new(); }
  async _new() {
    const t = await tabsRetry(() => chrome.tabs.create({ url: 'about:blank', active: false })); this.id = t.id;
    try { await chrome.tabs.update(t.id, { autoDiscardable: false }); } catch {}
    if (this.light) await blockHeavy(t.id);
  }
  async open(url) {
    this.loads++; this.lastUrl = url;
    try { await goto(this.id, url, this.navMs); }
    catch (e) {
      await this._drop();
      await this._new();
      await goto(this.id, url, this.navMs);
    }
  }
  async _drop() { await unblockTab(this.id, false); try { await tabsRetry(() => chrome.tabs.remove(this.id)); } catch {} }
  async run(func, arg, world) {
    try { return await inPage(this.id, func, arg, undefined, world); }
    catch (e) {
      const m = String(e?.message || e);
      if (/страница не отвечает/.test(m)) { try { await this._drop(); await this._new(); } catch {} throw e; }   // зависшую вкладку меняем на свежую
      if (/showing error page/i.test(m)) throw new Error(`сайт не открывается: Chrome показал страницу ошибки (${this.lastUrl || ''}); форум недоступен, адрес неверный или проблема с сертификатом. Если форум открывается только с VPN, включите VPN`);
      if (/No tab with id/i.test(m) && this.lastUrl && !this._rev) {   // вкладку закрыли (вы или Chrome): открываем заново и повторяем
        this._rev = true;
        try { await this._new(); await goto(this.id, this.lastUrl, this.navMs); return await inPage(this.id, func, arg); } finally { this._rev = false; }
      }
      throw e;
    }
  }
  async close() { if (this.id !== null) { await this._drop(); this.id = null; } }
}

// Открыть форму ответа и убедиться, что она доступна (при необходимости войти). Ничего не отправляет.
// who - аккаунт, под которым нужно писать (для взаимопиара); ensure() - вход, если вошли не тем.
export async function openReply(t, { base, eng, threadUrl, label, cfg, who, ensure, probeSession, probeArgs, good }) {
  const m = threadUrl.match(eng.tidRe);
  if (!m) return { status: 'error', error: `не смог вытащить id темы из ${threadUrl}` };
  const replyUrl = eng.replyUrl(base, m[1]);
  if (cfg && cfg.settings.fastSend !== false && !eng.noFast) {   // сначала пробуем без вкладки; не вышло — как раньше, во вкладке (phpBB, SMF, XenForo — только во вкладке)
    try {
      const fp = new FetchPage(cfg.settings.navTimeoutSec * 1000);
      await fp.request(replyUrl, { referer: threadUrl });
      const sess = (who && good) ? await fp.run(probeSession, probeArgs) : null; const okSession = !sess || good(sess);
      if (okSession && fp.status < 400) {
        const f = await fp.run(formExtract, { messageSel: eng.message, errorSel: eng.errorBox, captchaSel: CAPTCHA_SEL, loginForm: eng.loginForm, submitSel: eng.submit });
        if (f.found && !f.captcha && f.method === 'post') return { status: 'ready', fast: true, replyUrl, form: f, charset: /1251/i.test(f.acceptCharset) ? 'windows-1251' : fp.charset, openedAt: Date.now() };
      }
    } catch { /* быстрый путь не сработал — откроем вкладку */ }
  }
  // закрытая тема: форум отдаёт на форму ответа HTTP-ошибку, а сама тема открывается (Chronicle «Реклама №37»)
  const openForm = async () => {
    try { await t.open(replyUrl); await t.run(() => 1, {}); return null; } catch (e) {
      if (!/страницу ошибки/i.test(String(e?.message || e))) throw e;
      try { await t.open(threadUrl); } catch { throw e; }   // не открывается и сама тема — значит, форум недоступен
      const fl = await t.run(readFill, {}).catch(() => ({}));
      const lim = fl.limit || (fl.exact >= 1000 && fl.exact % 500 === 0 ? fl.exact : 0);
      if (lim && fl.est >= lim - 1) return { status: 'closed', limitFull: true, error: `в теме достигнут лимит сообщений: ${fl.est} из ${lim} — тема «${fl.title || ''}» заполнена, нужна новая рекламная тема` };
      return { status: 'closed', error: `форум не открывает форму ответа в теме «${fl.title || ''}»: тема закрыта или PR-аккаунту нельзя в ней писать` };
    }
  };
  { const c = await openForm(); if (c) return c; }
  if (who && ensure) {
    const s = await t.run(probeSession, probeArgs);
    if (!s.captcha && !good(s)) {
      const e = await ensure(); if (e) return e;
      const c = await openForm(); if (c) return c;
    }
  }
  const f = await t.run(fillForm, { messageSel: eng.message, errorSel: eng.errorBox, captchaSel: CAPTCHA_SEL, loginForm: eng.loginForm, text: '' });
  if (!f.found) {
    const why = whyClosed(f.error || '');
    if (why) return { status: 'closed', error: why };
    // смотрим саму тему: не набран ли в ней предел сообщений (тогда форум не даёт отвечать и пишет «Информация»)
    try {
      await t.open(threadUrl);
      const fl = await t.run(readFill, {});
      const lim = fl.limit || (fl.exact >= 1000 && fl.exact % 500 === 0 ? fl.exact : 0);
      if (lim && fl.est >= lim - 1) return { status: 'closed', limitFull: true, error: `в теме достигнут лимит сообщений: ${fl.est} из ${lim}${fl.limit ? '' : ' (ровное число, похоже на предел форума)'} — тема «${fl.title}» заполнена, нужна новая рекламная тема` };
    } catch {}
    if (f.hasLoginForm) return { status: 'login_failed', error: `вы не вошли на форум «${label}» (страница «${f.title || ''}», ${f.url || replyUrl})` };
    const body = f.bodyText || '';
    if (/привет,?\s*гость|войдите\s+или\s+зарегистрируйтесь|заметки\s+для\s+гостей|вы\s+не\s+вошли/i.test(body)) return { status: 'login_failed', error: `вы не вошли на форум «${label}»: после входа форум всё равно считает нас гостем (страница «${f.title || ''}»)` };
    if (/не\s+имеете\s+прав|нет\s+прав|access\s+denied|permission/i.test(body)) return { status: 'closed', noAccess: true, error: `нет прав писать в этой теме: форум ответил «${(body.match(/[^\n]*(не\s+имеете\s+прав|нет\s+прав)[^\n]*/i) || [''])[0].trim().slice(0, 90)}» (PR-аккаунту не разрешено отвечать или тема закрыта)` };
    const why2 = whyClosed(body, { skipLimit: true });
    if (why2) return { status: 'closed', error: why2 };
    return { status: 'error', error: 'на странице ответа нет поля сообщения (вероятно, нет прав писать в этой теме): ' + (f.error || body).replace(/\s+/g, ' ').slice(0, 160) };
  }
  return { status: 'ready', replyUrl, captcha: f.captcha, openedAt: Date.now() };
}

// Вписать текст в уже открытую форму и отправить. reopen() вызывается, если страница успела устареть.
const EMPTY_MSG = /не\s+указан\s+текст|ввести\s+текст|введите\s+(текст|сообщени)|пуст[а-яё]*\s+сообщени|сообщение\s+(слишком\s+коротк|не\s+может\s+быть\s+пуст)|enter\s+a\s+message|message\s+is\s+(empty|too\s+short)/i;

// Вписать текст в форму: в само поле и в визуальный редактор форума, затем проверить, что текст на месте.
async function fillMessage(t, eng, text, mode) {
  const f = await t.run(fillForm, { messageSel: eng.message, errorSel: eng.errorBox, captchaSel: CAPTCHA_SEL, loginForm: eng.loginForm, text });
  if (!f.found) return f;
  try { f.how = await t.run(syncEditors, { text, mode }, 'MAIN'); } catch { /* страница не дала выполнить скрипт: остаётся обычное заполнение */ }
  try { f.len = await t.run(messageLength, {}); } catch { f.len = -1; }
  return f;
}

// Отправка без вкладки: тот же запрос, что делает форма. Если форум не принял (капча, пустое сообщение, проверка
// источника, форма показана снова) — ничего не опубликовано, и мы спокойно повторяем во вкладке.
async function fastSend(t, ready, opts) {
  const { eng, text, cfg, dry, log, label, reopen } = opts;
  if (reopen && Date.now() - ready.openedAt > 120000) { const r = await reopen(); if (r.status !== 'ready') return r; ready = r; if (!ready.fast) return sendReply(t, ready, opts); }
  if (dry) return { status: 'dry_run' };
  const f = ready.form;
  const fields = [...f.fields, [f.msgName, text], ...(f.submit ? [f.submit] : [])];
  const { body, type } = formBody(fields, f.enctype, ready.charset);
  const fp = new FetchPage(cfg.settings.navTimeoutSec * 1000);
  try { await fp.request(f.action, { method: 'POST', body, headers: { 'Content-Type': type }, referer: ready.replyUrl }); }
  catch (e) { return { status: 'error', error: 'форум не ответил на отправку вовремя — проверьте тему вручную, сообщение могло опубликоваться' }; }
  const res = await fp.run(analyzeResult, { messageSel: eng.message, errorSel: eng.errorBox, captchaSel: CAPTCHA_SEL }).catch(() => null);
  if (!res) return { status: 'error', error: 'не удалось разобрать ответ форума после отправки — проверьте тему вручную' };
  res.url = fp.url;
  const c = classify(res, eng);
  const notPosted = c.status === 'captcha' || (c.status === 'error' && (res.hasMessage || EMPTY_MSG.test((res.error || '') + ' ' + (res.main || '')) || /referr?er|источник|доступ запрещ/i.test(res.error || '')));
  if (!notPosted) { if (c.status === 'ok' && log) await log(`    отправлено без открытия вкладки`); return c; }
  if (log) await log(`    «${label}»: без вкладки не получилось (${(res.error || c.error || c.status).slice(0, 90)}) — отправляю через вкладку.`, 'warn');
  await t.open(ready.replyUrl);
  return sendReplyTab(t, { replyUrl: ready.replyUrl, openedAt: Date.now() }, { ...opts, reopen: null });
}

export async function sendReply(t, ready, opts) {
  if (ready.fast) return fastSend(t, ready, opts);
  return sendReplyTab(t, ready, opts);
}
async function sendReplyTab(t, ready, opts0) {
  // во вкладке повторное открытие формы тоже должно идти во вкладке
  const reopen = opts0.reopen ? async () => { const r = await opts0.reopen(); if (r.fast) { await t.open(r.replyUrl); return { status: 'ready', replyUrl: r.replyUrl, openedAt: Date.now() }; } return r; } : null;
  const opts = { ...opts0, reopen };
  const r1 = await sendReplyOnce(t, ready, opts, 'set');
  if (opts.dry || r1.status !== 'error' || !EMPTY_MSG.test((r1.error || '') + ' ' + (r1.page || ''))) return r1;
  // форум не увидел текст (визуальный редактор или скрипт формы): открываем форму заново и «печатаем» текст
  if (opts.log) await opts.log(`    «${opts.label}»: форум не увидел текст сообщения, вписываю ещё раз по-другому…`, 'warn');
  let ready2;
  if (opts.reopen) { ready2 = await opts.reopen(); if (ready2.status !== 'ready') return r1; }
  else { await t.open(ready.replyUrl); ready2 = { ...ready, openedAt: Date.now() }; }
  return sendReplyOnce(t, ready2, opts, 'type');
}

async function sendReplyOnce(t, ready, { eng, text, label, cfg, dry, log, reopen, threadUrl, needles }, mode) {
  if (reopen && Date.now() - ready.openedAt > 120000) { const r = await reopen(); if (r.status !== 'ready') return r; ready = r; }
  const f = await fillMessage(t, eng, text, mode);
  if (!f.found) return { status: 'error', error: 'форма ответа пропала со страницы' };
  if (text && f.len === 0) return { status: 'error', error: 'не удалось вписать текст в поле сообщения (поле осталось пустым), ввести текст' };
  if (dry) {
    if (f.captcha) return { status: 'captcha', error: 'на форме ответа есть капча (в пробном режиме не ждём)' };
    return { status: 'dry_run' };
  }
  if (f.captcha) {
    if (cfg.settings.captchaMode === 'wait') return waitForHuman(t.id, ready.replyUrl, cfg, eng, label, log);
    return { status: 'captcha', error: 'на форме ответа капча' };
  }
  await new Promise((r) => setTimeout(r, 150 + Math.random() * 250));
  const navDone = navPromise(t.id, cfg.settings.navTimeoutSec * 1000, null);
  await navDone.ready;
  const clicked = await t.run(clickSubmit, { submitSel: eng.submit });
  if (!clicked) return { status: 'error', error: 'не нашёл кнопку отправки (селектор submit)' };
  try { await navDone.promise; } catch { /* ajax-форма: проверим страницу как есть */ }
  const res = await t.run(analyzeResult, { messageSel: eng.message, errorSel: eng.errorBox, captchaSel: CAPTCHA_SEL });
  const c = classify(res, eng);
  if (c.status === 'captcha' && cfg.settings.captchaMode === 'wait') return waitForHuman(t.id, res.url, cfg, eng, label, log);
  // phpBB, SMF, XenForo: верим только тому, что видим в теме. Не нашли своё сообщение — «не подтверждено», повторно не отправляем
  if (eng.verify && threadUrl && c.status !== 'captcha' && c.status !== 'flood' && !(c.status === 'ok' && eng.successUrl.test(res.url))) {
    if (c.status === 'error' && res.error && res.hasMessage) { c.page = (res.error || '') + ' ' + (res.main || ''); return c; }   // форум показал ошибку и форму снова — не отправлено
    const v = await verifyPosted(t, eng, threadUrl, text, needles).catch(() => ({ found: false }));
    if (v.found) { if (log) await log(`    сообщение нашлось в теме: ${v.url}`); return { status: 'ok', postUrl: v.url, verified: true }; }
    return { status: 'error', unverified: true, error: 'не удалось подтвердить публикацию: своего сообщения в теме не нашёл' + (res.error ? ` (форум написал: «${res.error.slice(0, 120)}»)` : '') + ' — проверьте тему вручную, повторно бот не отправляет' };
  }
  if (c.status === 'error') c.page = (res.error || '') + ' ' + (res.main || '');
  return c;
}

export async function submitReply(t, opts) {
  const r = await openReply(t, opts);
  if (r.status !== 'ready') return r;
  return sendReply(t, r, opts);
}

export async function executeJob(job, text, cfg, { dry = false, log }) {
  const eng = engineFor(job);
  const base = job.url.replace(/\/+$/, '');
  const m = job.thread.match(eng.tidRe);
  if (!m) return { status: 'error', error: `не смог вытащить id темы из ${job.thread}` };
  const t = new Tabber(cfg.settings.navTimeoutSec * 1000, cfg.settings.lightMode !== false);
  try {
    await t.init();
    return await submitReply(t, { base, eng, threadUrl: job.thread, text, label: job.forum, cfg, dry, log });
  } catch (e) {
    return { status: 'error', error: String(e?.message || e) };
  } finally {
    await t.close();
  }
}

// Проверка после отправки (phpBB, SMF, XenForo): открываем последнюю страницу темы и ищем своё сообщение
// по уникальной части текста — ссылке на рекламу партнёра у нас или по началу текста без разметки
export async function verifyPosted(t, eng, threadUrl, text, extra = []) {
  const urls = [...String(text || '').matchAll(/\[url=([^\]\s]+)\]|(https?:\/\/[^\s\[\]"]+)/gi)].map((m) => m[1] || m[2]);
  const plain = String(text || '').replace(/\[[^\]]*\]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  const needles = [...(extra || []), ...urls.filter((u) => /pid=|[?&]p=|#p\d|msg|post/i.test(u)), plain.slice(0, 60)].filter(Boolean);
  await sleep(1500);
  await t.open(threadUrl);
  const last = await t.run(lastPageHref, { pageSel: eng.pageLinks }).catch(() => threadUrl);
  if (last && last !== threadUrl) await t.open(last);
  let r = await t.run(findOwnPost, { postSel: eng.postSel || eng.firstPost, needles, authorSel: eng.author });
  if (!r.found) { await sleep(2500); await t.open(last || threadUrl); r = await t.run(findOwnPost, { postSel: eng.postSel || eng.firstPost, needles, authorSel: eng.author }); }
  return r;
}
