// Взаимопиар: PR-аккаунт входит на форум партнёра, копирует его рекламу, размещает у нас,
// затем размещает нашу рекламу у партнёра со ссылкой на то, где стоит его реклама.
import { ENGINES, CAPTCHA_SEL, forumBase, topicKey } from './engines.js';
import { DEFAULT_CONFIG } from './store.js';
import { topicTitleOnPage, topicSectionOnPage, codeTopicLinks, resolveSelfNick, captureCopyButtons, topicIdOnPage, detectEngine, findCreds, findPrButton, clickPrButton, probeSession, fillLogin, submitLogin, readLoginResult, collectLinks, readCodeBlocks } from './pageprobe.js';
import { FetchPage } from './fetchpage.js';
import { Tabber, openReply, sendReply, sleep, notify, navPromise, unblockTab } from './runner.js';
import { getRuntime, patchRuntime, getAdRot, setAdRot } from './store.js';
import { render, flyerTemplate } from './spintax.js';
import { DEFAULT_REPLY } from './store.js';

// Как называют рекламные разделы и темы. Чем выше вес, тем вероятнее, что это нужная тема взаимной рекламы.
const KW = [
  [/взаимн[а-яёa-z0-9_]*\s*[-–]?\s*(пиар|реклам)|рекламообмен|обмен[а-яёa-z0-9_]*\s+реклам|взаимопиар|взаимореклам/i, 12],
  [/ваш[а-яё]*(\s+[а-яёa-z]+){0,2}\s*[-–—/+&]\s*наш|наш[а-яё]*(\s+[а-яёa-z]+){0,2}\s*[-–—/+&]\s*ваш|ваш[а-яё]*\s+и\s+наш/i, 11],
  [/ваш[а-яё]*\s+объявлен/i, 8],   // «ваши жезлы — наши жезлы», «наша-ваша реклама»
  [/реклама\s+(ваших|других|чужих|партн[а-яёa-z0-9_]+|проект[а-яёa-z0-9_]*|форум[а-яёa-z0-9_]*)|ваша\s+реклам|реклам[а-яёa-z0-9_]*\s+форум/i, 10],
  [/взаимн/i, 8],
  [/пиар|\bpr\b|\bpiar\b/i, 6],
  [/реклам|листовк|\bads?\b|\badv\b|advert|promo/i, 4],
  // «почта †125 #2» в разделе «электронная почта» (FUNERAL RAVE): слабый признак — внутриигровую «совиную почту» отсеет проверка кода в первом сообщении
  [/(^|[^а-яё])почт[аы]?([^а-яё]|$)/i, 3],
  // «страница объявлений #3» (slavic stare): объявления с номером серии — рекламная тема; «Доска объявлений» без номера — нет
  [/объявлени[а-яё]*\s*[#№]\s*\d+/i, 4],
];
// это не сама рекламная тема: поиск соигроков, баннерообмен, архив — всегда;
// правила, шаблоны, заявки и т. п. — только если это главное в названии. «Ваша реклама #12 + правила» — рекламная тема
// (сильное рекламное слово стоит раньше), а «Правила рекламы» — нет.
// Партнёрские темы (заключение партнёрства, «Наши партнёры», союзы, сотрудничество) — НИКОГДА, только рекламные.
export const PARTNER_RE = /(партн[её]р|партнер|заключени|союз|сотрудничеств|affiliat|partner)/i;
const HARD_BAD = /(поиск\s+партн|соигрок|заключени|баннерообмен|обмен[а-яё]*\s+баннер|88\s*[xх×]\s*31|кнопк|архив)/i;
const SOFT_BAD = /(правил|шаблон|инструкц|как\s+(разместить|сделать)|заявк|статист|обсуждени|отзыв|оффтоп|вопрос|заказ)/i;   // «заказать рекламу» — платная реклама, не обмен
const kwScore = (t) => KW.reduce((m, [re, w]) => (re.test(t) ? Math.max(m, w) : m), 0);
const softOk = (t) => { const m = t.match(SOFT_BAD); if (!m) return true; const head = t.slice(0, m.index); return kwScore(head) >= 8 || (kwScore(head) >= 4 && /[#№]\s*\d+|\(\d+\)/.test(head)); };
const isBad = (t) => HARD_BAD.test(t) || !softOk(t);
const BAD = { test: isBad };
export const score = (t) => (isBad(t) ? 0 : kwScore(t));
// для ТЕМ: партнёрские темы (заключение партнёрства, «Наши партнёры», союзы) не годятся никогда.
// Разделы так не фильтруем: «Реклама и партнёрство» — обычное название рекламного раздела.
const isBadTopic = (t) => PARTNER_RE.test(t) || isBad(t);
// Партнёрский РАЗДЕЛ: «партнерка», «Наши партнёры», «Партнёрство» — без рекламных слов. «Реклама и партнёрство» — рекламный.
// «обмен ссылками» в описании такого раздела — про партнёрство, а не про рекламу.
export const isPartnerSection = (t) => !!t && PARTNER_RE.test(t) && kwScore(t.replace(new RegExp(PARTNER_RE.source, 'gi'), ' ')) < 4;
// Раздел, который назван только «Заключение» (без «партнёр», «союз», «сотрудничество»), а тема в нём прямо названа рекламной
// («Рекламная тема #73» у Мийрона. Другое измерение) — это рекламная тема, публиковать можно. Разделы со словами
// «партнёр/союз/сотрудничество» и темы с такими словами — по-прежнему никогда.
const onlyConclusion = (sec) => /заключени/i.test(sec) && !PARTNER_RE.test(sec.replace(/заключени[а-яё]*/gi, ' '));
export const partnerSectionBlocks = (sec, topicTitle = '') => isPartnerSection(sec)
  && !(onlyConclusion(sec) && topicTitle && !PARTNER_RE.test(topicTitle) && topicScore(topicTitle) >= 4);
const BADT = { test: isBadTopic };
export const topicScore = (t) => (isBadTopic(t) ? 0 : kwScore(t));
const rnd = (a, b) => new Promise((r) => setTimeout(r, a + Math.random() * (b - a)));

async function loginByHuman(t, probeArgs, cfg, who, log) {
  await unblockTab(t.id, false);
  const tab = await chrome.tabs.update(t.id, { active: true });
  try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
  await log(`Капча при входе на «${who.name}». Решите её и нажмите «Войти» (жду ${cfg.settings.captchaWaitSec} с).`, 'warn');
  await notify(cfg, 'Нужна капча', `Вход на «${who.name}»: решите капчу и нажмите «Войти».`);
  const end = Date.now() + cfg.settings.captchaWaitSec * 1000;
  while (Date.now() < end) {
    await sleep(3000);
    try { const s = await t.run(probeSession, probeArgs); if (s.loggedIn) return true; } catch {}
  }
  return false;
}

// Капча на странице (при входе, по кнопке PR-входа, Cloudflare): открываем вкладку и ждём, пока человек её пройдёт
async function waitCaptcha(t, probeArgs, cfg, who, log) {
  if (cfg.settings.captchaMode === 'skip') return false;
  await unblockTab(t.id, false);
  try { await chrome.tabs.reload(t.id); } catch {}
  try { const tab = await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
  const sec = Math.max(60, Number(cfg.settings.captchaWaitSec) || 240);
  await log(`Капча на «${who.name}»: открыла вкладку с проверкой — пройдите её (жду до ${sec} с).`, 'warn');
  await notify(cfg, 'Нужна капча', `«${who.name}»: пройдите проверку во вкладке, дальше бот продолжит сам.`);
  const end = Date.now() + sec * 1000;
  while (Date.now() < end) {
    await sleep(2500);
    try { const s = await t.run(probeSession, probeArgs); if (!s.captcha) { await log(`    «${who.name}»: проверка пройдена, продолжаю.`); return true; } } catch {}
  }
  return false;
}

// «Вошли тем аккаунтом, что нужен»: если форум показывает ник текущего аккаунта, сверяем его точно с ником/логином
// из карточки (или с ником, под которым форум пускает по кнопке PR-входа). Чужой аккаунт (например, личный,
// под которым браузер уже был залогинен) не подходит, даже если проверка ника в настройках выключена.
const sameNick = (a, b) => !!a && !!b && String(a).trim().replace(/\s+/g, ' ').toLowerCase() === String(b).trim().replace(/\s+/g, ' ').toLowerCase();
function makeGood(who, learned, verify) {
  return (s) => {
    if (!s.loggedIn) return false;
    const want = [who.nick, learned].filter(Boolean);
    if (s.selfNick) return want.some((n) => sameNick(n, s.selfNick));   // ник нужного аккаунта ещё не знаем — сначала войдём через PR-вход и запомним его
    return !verify || !who.nick || s.nickFound;
  };
}

// Выйти из текущего аккаунта на форуме: по ссылке «Выход», а если не помогло — удалить куки сессии этого сайта
async function forceLogout(t, base, probeArgs, s, log, why) {
  const host = new URL(base).host;
  await log(`    ${why}: выхожу из аккаунта${s.selfNick ? ' «' + s.selfNick + '»' : ''}.`);
  if (s.logoutHref) { try { await t.open(s.logoutHref); } catch {} }
  await t.open(base + '/'); let r = await t.run(probeSession, probeArgs);
  if (!r.loggedIn) return r;
  if (chrome.cookies) {
    const own = (c) => { const d = c.domain.replace(/^\./, ''); return d === host || d.endsWith('.' + host); };
    let list = []; try { list = await chrome.cookies.getAll({ url: base + '/' }); } catch {}
    for (const pass of [list.filter(own), list.filter((c) => !own(c))]) {
      for (const c of pass) { try { await chrome.cookies.remove({ url: (c.secure ? 'https://' : 'http://') + c.domain.replace(/^\./, '') + c.path, name: c.name, storeId: c.storeId }); } catch {} }
      if (!pass.length) continue;
      await t.open(base + '/'); r = await t.run(probeSession, probeArgs);
      if (!r.loggedIn) { await log('    вышел (сбросил куки входа этого форума).'); return r; }
    }
  }
  await log('    выйти из аккаунта не получилось.', 'warn');
  return r;
}

// Условия «вошли как надо» для openReply
export async function sessionCheck(who, eng, cfg) {
  const base = who.url.replace(/\/+$/, ''); const host = new URL(base).host;
  const learned = ((await getRuntime()).prNicks || {})[host] || '';
  const probeArgs = { captchaSel: CAPTCHA_SEL, loginProbe: eng.loginProbe, loginForm: eng.loginForm, userBox: eng.userBox, nickSel: eng.nickSel || '', nick: who.nick, nick2: learned };
  const verify = cfg.settings.verifyNick !== false && !!who.nick;
  return { probeSession, probeArgs, good: makeGood(who, learned, verify) };
}

// null - вошли как надо; иначе { status, error }
export async function ensureLogin(t, who, eng, cfg, log, opts = {}) {
  const base = who.url.replace(/\/+$/, '');
  const host = new URL(base).host;
  // Логин и пароль из «Наш форум» — только для нашего форума. Если они оказались в карточке партнёра (старые версии копировали их
  // при добавлении), на чужом форуме ими не входим: там вход кнопкой PR-входа или опубликованными логином и паролем.
  const our = cfg.exchange.our || {};
  const sameHost = (() => { try { return new URL(our.url).host === host; } catch { return false; } })();
  if (!sameHost && who.password && our.password && who.password === our.password) {
    await log(`«${who.name}»: в карточке логин и пароль от нашего форума — на чужом форуме их не использую, вхожу через PR-вход.`, 'warn');
    who = { ...who, nick: '', password: '' };
  }
  const learned = ((await getRuntime()).prNicks || {})[host] || '';   // ник, под которым форум входит по кнопке PR-входа
  const probeArgs = { captchaSel: CAPTCHA_SEL, loginProbe: eng.loginProbe, loginForm: eng.loginForm, userBox: eng.userBox, nickSel: eng.nickSel || '', nick: who.nick, nick2: learned };
  const verify = cfg.settings.verifyNick !== false && !!who.nick;
  let good = makeGood(who, learned, verify);
  // ник в шапке не виден (своё оформление): узнаём его из своего профиля, чтобы не выходить из уже вошедшего PR-аккаунта
  const probe = async () => {
    const r = await t.run(probeSession, probeArgs);
    if (r.loggedIn && !r.selfNick && !r.nickFound) {
      const n = await t.run(resolveSelfNick, {}).catch(() => '');
      if (n) { r.selfNick = n; r.nickFound = [who.nick, learned].filter(Boolean).some((x) => sameNick(x, n)); }
    }
    return r;
  };
  await t.open(base + '/');
  let s = await probe();
  if (s.captcha) {
    if (!(await waitCaptcha(t, probeArgs, cfg, who, log))) return { status: 'captcha', error: `защита от ботов на «${who.name}»: проверку не прошли` };
    await t.open(base + '/'); s = await probe();
  }
  if (good(s)) { if (s.selfNick) await log(`«${who.name}»: уже вошёл как ${s.selfNick}.`); return null; }
  // 1) Кнопка «PR-вход» на форуме: сама входит под PR-аккаунтом, пароль не нужен.
  //    Если в карточке указан пароль — входим именно этими логином и паролем, кнопку не трогаем.
  const prRe = cfg.settings.prLoginText || DEFAULT_CONFIG.settings.prLoginText;
  if (!who.password && s.loggedIn) {
    s = await forceLogout(t, base, probeArgs, s, log, `«${who.name}»: браузер вошёл под другим аккаунтом, нужен PR-вход`);
    if (s.loggedIn) return { status: 'login_failed', error: `на «${who.name}» браузер вошёл под аккаунтом «${s.selfNick || '?'}», а выйти из него не получилось — выйдите вручную или используйте отдельный профиль Chrome` };
  }
  for (const page of (who.password ? [] : ['/', eng.loginPath])) {
    if (page !== '/') await t.open(base + page);
    let btn = null; try { btn = await t.run(findPrButton, { re: prRe, custom: who.prButton }); } catch {}
    if (!btn) { await sleep(1500); try { btn = await t.run(findPrButton, { re: prRe, custom: who.prButton }); } catch {} }   // меню могло дорисоваться скриптом
    if (!btn) continue;
    await log(`«${who.name}»: нажимаю кнопку «${btn.label}»${btn.href ? ' (' + btn.href.slice(0, 80) + ')' : ''}.`);
    const navPr = navPromise(t.id, cfg.settings.navTimeoutSec * 1000, null); await navPr.ready;
    // нажимаем в мире самой страницы: ссылки вида javascript:pr_login() из изолированного мира срабатывают не везде (Аркхейм)
    try { await t.run(clickPrButton, {}, 'MAIN'); } catch { await t.run(clickPrButton, {}); }
    try { await navPr.promise; } catch { /* javascript:-кнопка могла войти без перехода: проверим по странице */ }
    let ok = null;
    for (let i = 0; i < 6 && !ok; i++) {
      try { const r = await probe(); if (r.captcha) { if (!(await waitCaptcha(t, probeArgs, cfg, who, log))) return { status: 'captcha', error: `капча при PR-входе на «${who.name}»: проверку не прошли` }; continue; } if (r.loggedIn) ok = r; } catch {}
      if (!ok) await sleep(1000);
    }
    let badPass = false;
    if (!ok) { try { badPass = await t.run(() => /неправильн[а-яё]*\s+(имя|логин|пароль)|неверн[а-яё]*\s+(имя|логин|пароль)|incorrect\s+(username|password)|invalid\s+(username|password)/i.test(document.body ? document.body.innerText : ''), {}); } catch {} }
    if (ok) s = ok;
    else { await t.open(base + '/'); s = await probe(); }
    if (s.loggedIn) {
      if (s.selfNick) { const rt = await getRuntime(); await patchRuntime({ prNicks: { ...(rt.prNicks || {}), [host]: s.selfNick } }); good = makeGood(who, s.selfNick, verify); }
      await log(`«${who.name}»: вошёл через PR-вход${s.selfNick ? ' как ' + s.selfNick : ''}.`); return null;
    }  // ник тут не сверяем: кнопка сама входит под нужным аккаунтом
    await log(`    после PR-входа: вошли=${s.loggedIn}, ник «${who.nick}» в шапке=${s.nickFound}`, 'warn');
    if (badPass) return { status: 'login_failed', noPr: true, error: `на «${who.name}» нет рабочего PR-входа: форум сам отклоняет свою кнопку PR-входа («неправильное имя и/или пароль» — пароль PR-аккаунта на форуме устарел) — форум пропускается` };
    break;
  }
  // 2) Вход по логину и паролю: из карточки партнёра, запомненные с прошлого раза или опубликованные на самом форуме
  if (!who.password) {
    const known = ((await getRuntime()).prCreds || {})[host];
    let cr = known && known.login ? known : null;
    if (!cr && !(known && known.none && Date.now() - known.ts < 7 * 864e5)) {
      await log(`«${who.name}»: кнопки PR-входа нет, ищу на форуме опубликованные логин и пароль PR-аккаунта…`);
      cr = await findPublishedCreds(t, base, eng, opts.pages || []);
      const all = (await getRuntime()).prCreds || {};
      await patchRuntime({ prCreds: { ...all, [host]: cr ? { login: cr.login, pass: cr.pass, ts: Date.now() } : { none: true, ts: Date.now() } } });
      if (cr) await log(`    нашёл: логин «${cr.login}» (${(cr.ctx || '').slice(0, 90)}…)`);
    }
    if (!cr) return { status: 'login_failed', noPr: true, error: `на «${who.name}» нет PR-входа: нет кнопки PR-входа, логин и пароль PR-аккаунта на форуме не опубликованы и в карточке не указаны — форум пропускается` };
    who = { ...who, nick: cr.login, password: cr.pass, _published: true };
    probeArgs.nick = cr.login; good = makeGood(who, learned, verify);
    await t.open(base + '/'); s = await probe();
    if (good(s)) return null;
  }
  if (s.loggedIn) {
    s = await forceLogout(t, base, probeArgs, s, log, `«${who.name}»: браузер вошёл под другим аккаунтом, а нужен «${who.nick}»`);
    if (s.loggedIn) return { status: 'login_failed', error: `на «${who.name}» браузер вошёл под аккаунтом «${s.selfNick || '?'}», а выйти из него не получилось — выйдите вручную или используйте отдельный профиль Chrome` };
  }
  await t.open(base + eng.loginPath);
  let filled = await t.run(fillLogin, { userSel: eng.loginUser, passSel: eng.loginPass, user: who.nick, pass: who.password });
  if (!filled) {   // на странице входа формы нет (свой адрес входа, форма в шапке): пробуем главную
    await t.open(base + '/');
    filled = await t.run(fillLogin, { userSel: eng.loginUser, passSel: eng.loginPass, user: who.nick, pass: who.password });
  }
  if (!filled) {   // формы нет — возможно, мы уже вошли (форум не показывает форму вошедшим): проверяем ещё раз
    try { await t.open(base + '/'); const s2 = await probe(); if (good(s2)) { await log(`«${who.name}»: уже вошли${s2.selfNick ? ' как ' + s2.selfNick : ''}.`); return null; } } catch {}
    return { status: 'login_failed', error: `не нашёл форму входа на «${who.name}»` };
  }
  const pre = await probe();
  if (pre.captcha) {
    if (cfg.settings.captchaMode === 'skip') return { status: 'captcha', error: `капча при входе на «${who.name}»` };
    if (!(await loginByHuman(t, probeArgs, cfg, who, log))) return { status: 'captcha', error: 'капчу при входе не решили вовремя' };
  } else {
    const nav = navPromise(t.id, cfg.settings.navTimeoutSec * 1000, null);
    await nav.ready;
    const how = await t.run(submitLogin, { passSel: eng.loginPass, submitSel: eng.loginSubmit });
    if (how === 'no-pass-field' || how === 'no-form') return { status: 'login_failed', error: `на «${who.name}» нет формы входа (${how})` };
    try { await nav.promise; } catch {}
    try { const r = await t.run(readLoginResult, {}); await log(`    ответ сайта после входа: ${r.url} · «${r.title}» · ${r.text.slice(0, 160)}`); } catch {}
  }
  await t.open(base + '/');
  s = await probe();
  if (s.captcha) {
    if (!(await waitCaptcha(t, probeArgs, cfg, who, log))) return { status: 'captcha', error: `капча после входа на «${who.name}»: проверку не прошли` };
    await t.open(base + '/'); s = await probe();
  }
  if (good(s) || (who._published && s.loggedIn && !s.selfNick)) {
    await log(`«${who.name}»: вошёл как ${s.selfNick || who.nick}.`);
    // вошли опубликованным PR-логином: запоминаем ник, чтобы в следующий раз не выходить и не входить заново
    if (who._published && (s.selfNick || who.nick)) { const rt = await getRuntime(); await patchRuntime({ prNicks: { ...(rt.prNicks || {}), [host]: s.selfNick || who.nick } }); }
    return null;
  }
  if (who._published) {
    const all = (await getRuntime()).prCreds || {}; delete all[host]; await patchRuntime({ prCreds: { ...all, [host]: { none: true, ts: Date.now() } } });
    return { status: 'login_failed', noPr: true, error: `на «${who.name}» нет рабочего PR-входа: кнопки нет, а опубликованные логин «${who.nick}» и пароль не подошли — форум пропускается` };
  }
  await log(`    диагностика входа: вошли=${s.loggedIn}, ник в шапке=${s.nickFound}, форма входа на главной=${s.hasLoginForm}, страница «${s.title}»`, 'warn');
  return { status: 'login_failed', error: `не удалось войти на «${who.name}» как «${who.nick}»: ${s.loggedIn && s.selfNick ? 'форум пустил под аккаунтом «' + s.selfNick + '» — проверьте логин в карточке' : 'проверьте логин и пароль'}${s.loggedIn && !s.selfNick ? ' (вход есть, но ник не найден в шапке — можно отключить проверку ника в настройках)' : ''}` };
}

async function findPublishedCreds(t, base, eng, pages) {
  const look = async () => { try { const r = await t.run(findCreds, {}); return r && r[0]; } catch { return null; } };
  await t.open(base + '/');
  let c = await look(); if (c) return c;
  const urls = pages.filter(Boolean);
  try {
    const links = await t.run(collectLinks, { hrefRe: `${eng.forumLinkRe.source}|${eng.topicLinkRe.source}` });
    for (const l of links) {
      if (l.page || !/пиар|(^|[^a-zа-я])pr([^a-zа-я]|$)|реклам|правил|аккаунт|для\s+гостей|информац/i.test(l.text)) continue;
      urls.push(l.last ? topicBase(l.href, eng) : l.href);
    }
  } catch {}
  for (const u of [...new Set(urls)].slice(0, 4)) { await t.open(u); c = await look(); if (c) return c; }
  return null;
}

const topicBase = (href, eng) => {
  if (eng && eng !== ENGINES.rusff && eng !== ENGINES.mybb) return topicKey(href, eng);
  const m = href.match(/^(https?:\/\/[^/]+\/)viewtopic\.php\?id=(\d+)/);
  return m ? `${m[1]}viewtopic.php?id=${m[2]}` : href;
};
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xx: 20 };
export const titleNum = (t) => {
  const mm = t.match(/[#№]\s*(\d+)\D{0,6}?[#№]\s*(\d+)\s*$/);   // «Реклама №37 #2» — вторая часть темы №37
  if (mm && Number(mm[1]) < 1900) return Number(mm[1]) + Math.min(999, Number(mm[2])) / 1000;
  const m = t.match(/[#№]\s*(\d+)/) || t.match(/(?:часть|ч\.|vol\.?|том|выпуск|part)\s*(\d+)/i) || t.match(/(\d+)\s*[-‑–]?\s*(?:я|ая|ый|ой|й|st|nd|rd|th)\b/i) || t.match(/(\d+)\s*$/) || t.match(/(\d+)/);
  if (m) { const n = Number(m[1]); return n > 1900 && n < 2100 ? 0 : n; }   // год в названии - не номер
  const r = t.trim().toLowerCase().match(/\b(xv|xiv|xiii|xii|xi|ix|x|viii|vii|vi|v|iv|iii|ii|i)\s*$/);
  return r ? ROMAN[r[1]] || 0 : 0;
};
// «основа» названия без номера: чтобы понимать, что «Реклама #91» и «Реклама #92» - одна серия
export const stem = (t) => t.toLowerCase().replace(/[#№]?\s*\d+\s*(?:-?[а-я]{1,2})?\s*$/i, '').replace(/[^а-яa-z]+/gi, ' ').trim();


const isTopic0 = (l, eng) => eng.topicLinkRe.test(l.href) || /viewtopic\.php\?pid=\d+/.test(l.href);
async function discover(t, partner, eng, log) {
  const base = partner.url.replace(/\/+$/, '');
  await t.open(base + '/');
  let st = {}; try { st = await t.run(detectEngine, {}); } catch {}
  const hrefRe = `${eng.forumLinkRe.source}|${eng.topicLinkRe.source}|viewtopic\\.php\\?pid=\\d+`;   // ещё ссылки на сообщение (…?pid=N)
  let links = await t.run(collectLinks, { hrefRe });
  if (!links.some((l) => score(l.text) > 0)) { await sleep(1500); links = await t.run(collectLinks, { hrefRe }); }
  // на главной сайта нет ссылок на разделы: форум лежит в подпапке (magismo.org/forum) или за порталом (home.php)
  let fbase = base;
  if (!links.some((l) => eng.forumLinkRe.test(l.href)) && eng.indexPaths) {
    for (const ip of eng.indexPaths) {
      try {
        await t.open(base + ip);
        const l2 = await t.run(collectLinks, { hrefRe });
        if (l2.some((l) => eng.forumLinkRe.test(l.href))) { links = l2; fbase = forumBase(l2.find((l) => eng.forumLinkRe.test(l.href)).href, base); await log(`    форум лежит по адресу ${fbase}`); break; }
      } catch {}
    }
  }
  const seen = new Set(); const topics = []; const forums = [];
  for (const l of links) {
    if (l.page && !l.last) continue;
    const names = [l.text, ...String(l.alt || '').split(' | ')].filter(Boolean);   // у ссылки на раздел бывает два названия: «Obiter Dictum» и «обмен рекламными листовками»
    if ((isTopic0(l, eng) ? partnerSectionBlocks(l.rowName, l.text) : isPartnerSection(l.rowName)) || (!isTopic0(l, eng) && isPartnerSection(names.join(' | ')))) continue;   // темы и подразделы партнёрского раздела — никогда
    const isTopic = eng.topicLinkRe.test(l.href) || /viewtopic\.php\?pid=\d+/.test(l.href);
    let sc = isTopic ? topicScore(l.text) : Math.max(...names.map(score));
    if (!isTopic && sc && score(l.text) < sc) l.text = names.find((n) => score(n) === sc) || l.text;   // в журнал — рекламное название
    // раздел с «поэтическим» названием: смотрим описание («НЕФРИТОВЫЙ ЖЕЗЛ [реклама]»)
    let viaCtx = false;
    if (!sc && !l.last && l.ctx && !(isTopic ? BADT : BAD).test(l.text)) {   // только начало описания: «[реклама]» рядом с названием, а не случайное слово в тексте
      const head = l.ctx.replace(l.text, '').trim().slice(0, 50);
      const c = score(head); if (c >= 4) { sc = c - 1; viaCtx = true; }
    }
    if (!sc && !l.last && !isTopic && l.tags && !BAD.test(l.text)) { const c = score(l.tags); if (c >= 4) { sc = c - 1; viaCtx = true; } }   // пометка «# реклама» в строке раздела
    // «последнее сообщение» в строке рекламного раздела на главной — это активная рекламная тема, как бы она ни называлась
    // («Ваши м@йлы #78» в разделе «РЕКЛАМА»)
    if (!sc && l.last && isTopic && l.rowHead && !BAD.test(l.rowHead) && !BADT.test(l.text)) { const f = score(l.rowHead); if (f >= 4) sc = f - 1; }
    if (!sc) continue;
    if (isTopic) {
      const href = topicBase(l.href, eng); if (seen.has(href)) continue; seen.add(href);
      topics.push({ href, text: l.text, sc: sc + (l.last ? 1 : 0), n: titleNum(l.text), last: !!l.last });
    } else forums.push({ href: l.href, text: l.text, sc, viaCtx });
  }
  // «Активные темы» форума: рекламная тема почти всегда там (у Мийрона «Общая рекламная тема #173», даже если в карточке старая)
  const recent = [];
  const recentPath = eng.recentPath || (eng === ENGINES.rusff ? '/search.php?action=show_recent' : '');
  if (recentPath) {
    try {
      await t.open(fbase + recentPath);
      const rl = await t.run(collectLinks, { hrefRe: eng.topicLinkRe.source, within: '.tclcon, .tcl, #pun-searchtopics, .forum, table' });
      for (const l of rl) {
        if (l.page || l.last) continue;
        const sc = topicScore(l.text); if (sc < 4) continue;
        const href = topicBase(l.href, eng); if (seen.has(href) || recent.some((x) => x.href === href)) continue;
        recent.push({ href, text: l.text, sc, n: titleNum(l.text) });
      }
      recent.sort((a, b) => b.sc - a.sc || b.n - a.n);
      if (recent.length) await log(`    в «Активных темах»: ` + recent.slice(0, 3).map((x) => `«${x.text}»`).join(', '));
    } catch { /* поиск закрыт для гостей — не страшно */ }
  }
  topics.sort((a, b) => b.sc - a.sc || b.n - a.n);
  forums.sort((a, b) => b.sc - a.sc);
  // смотрим два лучших раздела, а не один: у Soul Love «Пиар» (личные темы игроков, писать нельзя) весит больше, чем
  // «Перерыв на рекламу», где лежит общая «Рекламообмен #446». Темы потом сравниваем по силе их собственного названия.
  let fromForum = [];
  for (const best of forums.slice(0, 2)) {
    try {
      await t.open(best.href);
      const tl = (await t.run(collectLinks, { hrefRe: eng.topicLinkRe.source, within: eng.topicList || '.tclcon, .subject_new, .subject_old, [id^=tid_], .topictitle, .topic-title' })).filter((l) => !l.last && !l.page);
      const seenF = new Set(); const ft = [];
      tl.forEach((l, i) => { const u = topicBase(l.href, eng); if (seenF.has(u)) return; seenF.add(u); ft.push({ ...l, href: u, sc: topicScore(l.text), i }); });
      // открытая тема с самым подходящим названием; среди одинаковых — с наибольшим номером («Реклама #8»)
      const open = ft.filter((x) => !x.closed && !BADT.test(x.text));
      // темы без «рекламных» слов берём, только если сам раздел явно рекламный («Реклама», «[реклама]») и подходящих по названию нет;
      // иначе в кандидаты попадают «F.A.Q.», «Занятые внешности» и т. п.
      const named = open.filter((x) => x.sc > 0);
      // раздел, найденный по описанию («cornucopia — реклама»): темы там называются как угодно («свежие газеты #10») — берём свежие по номеру
      const byNum = (xs) => xs.slice().sort((a, b) => titleNum(b.text) - titleNum(a.text) || a.i - b.i);
      const pool = (named.length ? named : (!best.viaCtx && best.sc >= 4 ? open.slice(0, 3) : (best.viaCtx && best.sc >= 3 ? byNum(open).slice(0, 3) : [])))
        .map((x) => ({ ...x, sc: x.sc || 3 }));   // тема без рекламных слов в рекламном разделе — слабый, но кандидат
      pool.sort((a, b) => b.sc - a.sc || titleNum(b.text) - titleNum(a.text) || a.i - b.i);
      fromForum.push(...pool.slice(0, 5));
      if (pool.length) await log(`    раздел «${best.text}»: ` + pool.slice(0, 3).map((x) => `«${x.text}»`).join(', '));
    } catch { /* раздел не открылся — смотрим следующий */ }
  }
  // порядок: активные темы (ссылка «последнее сообщение» в рекламном разделе) → темы раздела → прочие ссылки
  // все кандидаты сравниваем по силе названия («Рекламообмен #446» сильнее «Реклама [Hazel Mayflower] #1»); при равенстве —
  // активная тема из строки рекламного раздела, потом «Активные темы», темы разделов, прочие ссылки
  const cand = []; const add = (x) => { const o = cand.find((c) => c.href === x.href); if (o) { o.sc = Math.max(o.sc, x.sc || 0); return; } cand.push({ href: x.href, text: x.text, sc: x.sc || 0, k: cand.length }); };
  topics.filter((x) => x.last).forEach(add); recent.slice(0, 3).forEach(add); fromForum.forEach(add); topics.filter((x) => !x.last).forEach(add);
  cand.sort((a, b) => b.sc - a.sc || a.k - b.k);
  const out = cand.map(({ href, text }) => ({ href, text }));
  if (out.length) await log(`Кандидаты на рекламную тему «${partner.name}»: ` + out.slice(0, 4).map((c) => `«${c.text}»`).join(', '));
  else await log(`На главной «${partner.name}» нет ссылок на рекламу/пиар (проверено ${links.length} ссылок на разделы и темы)${st.empty ? '; форум показывает «Форум пуст»' : ''}`);
  return { items: out.slice(0, 6), frozen: !!st.frozen, empty: !!st.empty, maint: !!st.maint };
}

const partnerSectionError = (sec, url) => `тема лежит в разделе «${sec}» — это партнёрский раздел, а не рекламный (${url}). В партнёрских темах бот рекламу не публикует — тема пропускается`;
const partnerTopicError = (title, url) => `тема «${title}» — партнёрская, а не рекламная (${url}). В партнёрских темах бот рекламу не публикует — форум пропускается`;

// Код принадлежит этому форуму: в нём его адрес или тот же «ник» на другом домене (wildcross.rusff.me ↔ wildcross.ru)
function ownsCode(b, partner, d) {
  const hs = [partner.url, d && d.url].filter(Boolean).map((u) => { try { return new URL(u).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } }).filter(Boolean);
  const low = b.toLowerCase();
  if (hs.some((h) => low.includes(h))) return true;
  return hs.some((h) => { const lab = h.split('.')[0]; return lab.length >= 4 && new RegExp('//(www\\.)?' + lab.replace(/[^a-z0-9-]/g, '') + '\\.').test(low); });
}

// Код рекламы партнёра: берём блок «Код:» из первого сообщения темы прямо со страницы (цитировать ничего не нужно).
// Сначала читаем тему без вкладки; если не вышло (форум требует скриптов, защита от ботов и т. п.) — во вкладке
async function readPartnerAd(t, partner, eng, threadUrl, cfg) {
  if (cfg && cfg.settings.fastSend !== false) {
    try {
      const fp = new FetchPage(cfg.settings.navTimeoutSec * 1000);
      const r = await readPartnerAdOn(fp, partner, eng, threadUrl);
      if (!r.error || r.partnerTopic) return r;
    } catch { /* читаем во вкладке */ }
  }
  return readPartnerAdOn(t, partner, eng, threadUrl);
}
async function readPartnerAdOn(t, partner, eng, threadUrl, opts = {}) {
  await t.open(threadUrl);
  let r = await t.run(readCodeBlocks, { firstPostSel: eng.firstPost, codeSel: eng.codeBlock });
  if (!r.blocks.length) { await sleep(1500); r = await t.run(readCodeBlocks, { firstPostSel: eng.firstPost, codeSel: eng.codeBlock }); }   // страница могла дорисоваться
  if (!r.noPost && !r.blocks.length && !(r.quoted || []).length) {   // кода нет, но есть кнопка копирования рекламы: нажимаем и перехватываем
    try { const cp = await t.run(captureCopyButtons, { firstPostSel: eng.firstPost }, 'MAIN'); if (cp && cp.length) { r.blocks = cp; (r.diag || (r.diag = {})).copied = cp.length; } } catch {}
  }
  const d = r.diag || {};
  const tt = await t.run(topicTitleOnPage, { site: partner.name }).catch(() => '');
  if (tt && PARTNER_RE.test(tt)) return { error: partnerTopicError(tt, threadUrl), partnerTopic: true };
  const sec = await t.run(topicSectionOnPage, {}).catch(() => '');
  if (partnerSectionBlocks(sec, tt)) return { error: partnerSectionError(sec, threadUrl), partnerTopic: true };
  if (!r.noPost && !r.blocks.length && (r.quoted || []).length) {   // код рекламы оформлен рамкой-цитатой: берём, если в нём адрес этого форума
    const own = r.quoted.filter((b) => ownsCode(b, partner, d));
    if (own.length) r.blocks = own;
  }
  if (!r.noPost && !r.blocks.length && !opts.linked) {   // код лежит в отдельной теме («Код нашей рекламы»), а здесь только ссылка на неё
    const links = await t.run(codeTopicLinks, { firstPostSel: eng.firstPost }).catch(() => []);
    for (const u of links || []) {
      const lr = await readPartnerAdOn(t, partner, eng, u, { linked: true }).catch((e) => ({ error: String(e?.message || e) }));
      if (!lr.error) return { ...lr, codeThread: u, title: (tt || lr.title || '').slice(0, 200) };
    }
  }
  if (r.noPost) return { error: `не нашёл сообщений в рекламной теме: страница «${d.title || '?'}» (${d.url || threadUrl}); тема не существует или недоступна PR-аккаунту` };
  if (!r.blocks.length) return { error: `в первом сообщении рекламной темы нет блока «Код:» с рекламой (страница «${d.title || '?'}», сообщение ${d.postId || '?'}, блоков pre: ${d.pre ?? '?'}, загрузка: ${d.ready || '?'})` };
  // Настоящая реклама — BBCode со ссылкой ([url=…]) и обычно картинкой. Не берём HTML-кнопки баннерообмена (<a><img>),
  // анкеты-заявки («1. Название… 2. Ссылка…»), голое название форума и прочие служебные блоки.
  const kind = (b) => {
    if (/<a\s+href|<img\s/i.test(b) && !/\[(url|img)/i.test(b)) return 'html';
    if (!/\[url\s*=|\[img\]/i.test(b)) return 'text';
    if (/(^|\n)\s*1[.)]\s/.test(b) && /(^|\n)\s*2[.)]\s/.test(b) && /(назван|ссылк|адрес|код\s+ваш|ваш\s+ответ)/i.test(b)) return 'form';
    if (b.replace(/\[[^\]]*\]/g, '').trim().length < 3 && !/\[img\]/i.test(b)) return 'text';
    return 'ad';
  };
  const kinds = r.blocks.map(kind);
  const ads = r.blocks.filter((b, i) => kinds[i] === 'ad');
  if (!ads.length) {
    if (kinds.includes('html') && !kinds.includes('form')) return { error: 'это баннерообмен (HTML-кнопки 88×31 по заявке), а не тема взаимной рекламы' };
    const what = [...new Set(kinds)].map((k) => ({ html: 'HTML-кнопки', form: 'анкета-заявка', text: 'текст без ссылки' }[k])).join(', ');
    return { error: `в первом сообщении рекламной темы нет блока «Код:» с рекламой форума (есть только: ${what || 'ничего'})` };
  }
  // свой код форума — тот, где есть его адрес (с учётом переезда на другой домен)
  const own = ads.filter((b) => ownsCode(b, partner, d));
  if (opts.linked && !own.length) return { error: 'в теме по ссылке нет кода рекламы этого форума' };
  const list = own.length ? own : ads;
  const n = Math.max(1, Number(partner.codeIndex) || 1);
  const pick = list[Math.min(n, list.length) - 1];
  return { text: pick, count: r.blocks.length, title: (tt || '').slice(0, 200) };
}

const isPostLink = (u) => /(pid=\d+|#p\d+|#pid\d+)/.test(u || '');

// Подготовка обмена (шаги 1-2): найти тему, скопировать код рекламы, проверить вход и открыть форму ответа у партнёра.
// Ничего не публикует, поэтому её можно делать заранее, пока идёт пауза на нашем форуме.
export async function prepareExchange(partner0, cfg, { log, state, discovered, adCache, dry = false }) {
  const partner = { ...partner0, name: partner0.name || new URL(partner0.url).host };
  const our = cfg.exchange.our;
  let ePar = ENGINES[partner.engine || 'rusff'];
  const parBase = partner.url.replace(/\/+$/, '');
  const extra = {};
  if (!our.adThread) return { status: 'error', error: 'в настройках не указана рекламная тема вашего форума', extra };
  const tp = new Tabber(cfg.settings.navTimeoutSec * 1000, cfg.settings.lightMode !== false);   // вкладка партнёра
  const started = Date.now();
  const inner = async () => {
    await tp.init();
    extra.stage = 'read';
    await log(`1/5 «${partner.name}»: ищу рекламную тему и копирую код рекламы…`);
    // движок форума: по адресу его не всегда угадать (свои домены), поэтому смотрим на страницу один раз и запоминаем
    {
      const host = new URL(parBase).host;
      let eng = ((await getRuntime()).engines || {})[host];
      if (!eng) {
        // rusff/mybb.ru и MyBB — как раньше; phpBB, SMF, XenForo — по большинству признаков на странице.
        // На главной сайта движка может не быть (портал, форум в подпапке): смотрим ещё /forum/, /forums/, /index.php
        const pick = (d) => { const other = [['phpbb', d.phpbb || 0], ['smf', d.smf || 0], ['xenforo', d.xf || 0]].sort((x, y) => y[1] - x[1])[0]; return d.punbb ? 'rusff' : d.mybb ? 'mybb' : (other[1] >= 2 ? other[0] : ''); };
        let d = {};
        for (const path of ['/', '/forum/', '/forums/', '/index.php']) {
          try { await tp.open(parBase + path); d = await tp.run(detectEngine, {}); } catch { d = {}; }
          eng = pick(d); if (eng) break;
        }
        if (!eng) return { status: 'error', unsupported: true, error: `форум «${partner.name}» работает не на rusff/mybb, phpBB, SMF или XenForo${d.gen ? ' (' + d.gen + ')' : ''}: такой движок бот не поддерживает — форум пропускается`, extra };
        await patchRuntime({ engines: { ...((await getRuntime()).engines || {}), [host]: eng } });
      }
      if (ENGINES[eng] !== ePar) { await log(`    движок форума: ${(ENGINES[eng] && ENGINES[eng].label) || eng}`); ePar = ENGINES[eng]; partner.engine = eng; }
    }
    const retryable = (r) => r.status === 'closed' || r.limitFull || /партнёрская, а не рекламная|партнёрский раздел|нет прав писать|баннерообмен|нет блока «код|не нашёл сообщений|нет поля сообщения|не найдена страница/i.test(r.error || '');
    let carried = null;   // код, скопированный из темы, в которую нельзя писать («Код нашей рекламы», закрыта)
    const attempt = async (threadUrl) => {
      extra.partnerThread = threadUrl;
      await log(`    тема: ${threadUrl}`);

      const ourPostUrl = state?.ourPostUrl || null;
      let partnerAd = null;
      if (!ourPostUrl) {
        const ttl = (Number(cfg.settings.adCacheHours) || 0) * 3600 * 1000;
        const c = !dry && ttl > 0 ? (adCache || {})[partner.id] : null;
        if (c && c.thread === threadUrl && c.text && Date.now() - c.ts < ttl) {
          partnerAd = c.text; if (c.title) extra.partnerTitle = c.title;
          await log(`    беру запомненный код рекламы (скопирован ${Math.max(1, Math.round((Date.now() - c.ts) / 60000))} мин назад), страницу не загружаю.`);
        } else {
          // тема удалена или переехала: форум отдаёт пустую страницу ошибки — это «тема недоступна», а не «форум не открывается»
          const safeRead = async () => { try { return await readPartnerAd(tp, partner, ePar, threadUrl, cfg); } catch (e) { return { error: `не найдена страница темы (${String(e?.message || e).slice(0, 120)})` }; } };
          let r = await safeRead();
          if (r.error && !r.partnerTopic) {   // возможно, раздел виден только после входа
            const la = await ensureLogin(tp, { ...partner, url: forumBase(threadUrl, parBase) || parBase }, ePar, cfg, log, { pages: [threadUrl] });
            if (la) return { ...la, extra };
            r = await safeRead();
          }
          if (r.error && carried && /нет блока «код/i.test(r.error)) {   // код взяли в отдельной теме (закрытой для ответов) — публикуем его здесь
            await log(`    в этой теме кода нет — беру код рекламы из темы ${carried.from}`);
            r = { text: carried.text, title: '' };
          }
          if (r.error) return { status: 'error', error: r.error, extra };
          if (r.codeThread) await log(`    код рекламы лежит в отдельной теме: ${r.codeThread}`);
          partnerAd = r.text; if (r.title) extra.partnerTitle = r.title;
          extra.adFresh = { thread: threadUrl, text: partnerAd, title: r.title || '' };
          await log(`    скопировано ${partnerAd.length} симв.: ${partnerAd.slice(0, 80).replace(/\s+/g, ' ')}…`);
        }
        extra.partnerAdPreview = partnerAd.slice(0, 160);
      } else {
        await log(`    реклама «${partner.name}» у нас уже размещена (${ourPostUrl}), копировать не нужно.`);
      }

      // заранее открываем форму ответа у партнёра: проверяем вход и права ДО того, как что-то публиковать у себя
      extra.stage = 'partner_login';
      await log(`2/5 «${partner.name}»: проверяю вход ${partner.nick || 'PR-аккаунта'} и форму ответа…`);
      const who = { ...partner, url: forumBase(threadUrl, parBase) || parBase };   // форум бывает в подпапке: magismo.org/forum
      const sp = await sessionCheck(who, ePar, cfg);
      const openPar = () => openReply(tp, { base: who.url, eng: ePar, threadUrl, label: partner.name, cfg, who,
        ensure: () => ensureLogin(tp, who, ePar, cfg, log, { pages: [threadUrl] }), ...sp });
      let readyPar;
      try { readyPar = await openPar(); } catch (e) { readyPar = { status: 'error', error: `не найдена страница ответа (${String(e?.message || e).slice(0, 120)})` }; }
      if (readyPar.status === 'ready') {   // последняя проверка перед публикацией: тема не партнёрская
        const tt = extra.partnerTitle || await tp.run(topicTitleOnPage, { site: partner.name }).catch(() => '');
        if (tt && !extra.partnerTitle) extra.partnerTitle = tt.slice(0, 200);
        if (tt && PARTNER_RE.test(tt)) return { status: 'error', error: partnerTopicError(tt, threadUrl), extra };
        const sec = await tp.run(topicSectionOnPage, {}).catch(() => '');
        if (partnerSectionBlocks(sec, tt)) return { status: 'error', error: partnerSectionError(sec, threadUrl), extra };
      }
      if (readyPar.status !== 'ready' && partnerAd && !carried) carried = { text: partnerAd, from: threadUrl };   // тема с кодом, но писать в неё нельзя
      if (readyPar.status !== 'ready') return { status: readyPar.status, error: readyPar.error, limitFull: readyPar.limitFull, limitTitle: ((readyPar.error || '').match(/тема «([^»]+)» заполнена/) || [])[1] || '', extra };
      return { status: 'ready', tp, readyPar, openPar, partnerAd, ourPostUrl, threadUrl, extra, started, prepMs: Date.now() - started, ePar };
    };
    // Адрес темы: указан вручную, запомнен с прошлого раза или ищется на форуме. Если тема не подошла (закрыта, нет кода,
    // нет поля ответа), пробуем следующую найденную, а запомненную перепроверяем поиском заново.
    let list = partner.adThread ? [{ href: partner.adThread, text: '' }] : (discovered ? [{ href: discovered, text: '' }] : null);
    let fromDiscover = false, loggedIn = false, empty = false, attempts = 0;
    const tried = new Set(); let last = null; let fullUrl = null, parentTried = false;
    const full = [];   // серии тем («Реклама #N»), в которых уже нет места: меньшие номера той же серии пропускаем
    for (let round = 0; round < 3; round++) {
      if (!list) {
        const d = await discover(tp, partner, ePar, log); fromDiscover = true; empty = d.empty;
        if (d.maint && !d.items.length) return { status: 'error', error: `на «${partner.name}» профилактика или форум закрыт — форум пропускается`, extra };
        if (d.frozen && !d.items.length) return { status: 'error', frozen: true, error: `на «${partner.name}» пиар приостановлен: форум на заморозке — форум пропускается`, extra };
        list = d.items;
      }
      for (const c of list) {
        const url = c.href;
        if (tried.has(url) || attempts >= 6) continue; tried.add(url);
        if (c.text && full.some((f) => f.stem === stem(c.text) && titleNum(c.text) <= f.n)) continue;
        attempts++;
        let url2 = url;
        if (/viewtopic\.php\?pid=\d+/.test(url) && !/[?&]id=\d+/.test(url)) {   // ссылка на сообщение: узнаём номер самой темы
          try { await tp.open(url); const id = await tp.run(topicIdOnPage, {}); if (id) url2 = `${new URL(tp.lastUrl || url).origin}/viewtopic.php?id=${id}`; } catch {}
          if (url2 !== url) { if (tried.has(url2)) continue; tried.add(url2); }
        }
        if (fromDiscover) { extra.discovered = true; extra.discoveredThread = url2; }
        const r = await attempt(url2);
        if (r.status === 'ready') return r;
        last = r;
        if (r.limitFull) { full.push({ stem: stem(c.text || r.limitTitle || ''), n: titleNum(c.text || r.limitTitle || '') }); fullUrl = url2; }
        else if ((r.status === 'closed' || /нет прав писать/i.test(r.error || '')) && !fullUrl) fullUrl = url2;   // закрытая тема (или тема только с кодом): рекламная обычно лежит в том же разделе   // закрытая старая тема: новая обычно лежит в том же разделе
        if (!retryable(r)) return r;
        await log(`    тема не подошла (${String(r.error || r.status).slice(0, 110)}), пробую другую.`, 'warn');
      }
      // тема заполнена, а новой среди кандидатов нет: открываем раздел этой темы и берём более новую («реклама #66» вместо #65)
      if (fullUrl && !parentTried && attempts < 8) {
        parentTried = true;
        try {
          await tp.open(fullUrl);
          const fl = await tp.run(collectLinks, { hrefRe: ePar.forumLinkRe.source, within: '#pun-crumbs1, #pun-crumbs2, .crumbs, .navigation, .linkst, .breadcrumb, #nav-breadcrumbs, .navigate_section, .linktree, .p-breadcrumbs' });
          const sec = fl.filter((l) => ePar.forumLinkRe.test(l.href)).pop();
          if (sec) {
            await tp.open(sec.href);
            const tl = (await tp.run(collectLinks, { hrefRe: ePar.topicLinkRe.source, within: ePar.topicList || '.tclcon, .subject_new, .subject_old, [id^=tid_], .topictitle, .topic-title' })).filter((l) => !l.last && !l.page && !l.closed && !BADT.test(l.text));
            const fresh = tl.map((l) => ({ href: topicBase(l.href, ePar), text: l.text })).filter((x) => !tried.has(x.href) && !full.some((f) => f.stem === stem(x.text) && titleNum(x.text) <= f.n))
              .sort((a, b) => titleNum(b.text) - titleNum(a.text));
            if (fresh.length) { await log(`    в разделе «${sec.text}» пробую: ` + fresh.slice(0, 3).map((x) => `«${x.text}»`).join(', ')); list = fresh.slice(0, 3); attempts = Math.min(attempts, 5); round--; continue; }
          }
        } catch {}
      }
      if (attempts >= 6) break;
      if (!fromDiscover) {   // указанная или запомненная тема не сработала (удалена, заполнена, недоступна): ищем на форуме заново
        await log(`    тема из карточки не подошла — ищу рекламную тему на форуме.`);
        list = null; continue;
      }
      if (loggedIn) break;
      // гостю тема могла быть не видна (скрытые разделы, «Форум пуст»): входим PR-аккаунтом и ищем ещё раз
      await log(`    вхожу PR-аккаунтом и ищу рекламную тему ещё раз…`);
      const la = await ensureLogin(tp, partner, ePar, cfg, log, {});
      if (la) return { ...la, extra };
      loggedIn = true; list = null;
    }
    if (last) return last;
    return { status: 'error', noThread: true, error: empty
      ? `на «${partner.name}» разделы скрыты даже от PR-аккаунта (форум показывает «Форум пуст») — форум пропускается`
      : `на «${partner.name}» нет темы взаимной рекламы (искала по названиям и описаниям разделов: «реклама», «пиар», «взаимопиар», «рекламообмен», «листовки» и т. п., в том числе после входа) — форум пропускается`, extra };
  };
  let res;
  try { res = await inner(); } catch (e) { res = { status: 'error', error: String(e?.message || e), extra }; }
  if (res.status !== 'ready') await tp.close();
  return res;
}

// Публикация (шаги 3-5): реклама партнёра у нас, затем наша реклама у партнёра.
// ourTab - общая вкладка нашего форума, если обменов идёт несколько подряд (тогда она не закрывается).
export async function publishExchange(prep, partner0, cfg, { dry = false, log, hooks, ourTab = null }) {
  const partner = { ...partner0, name: partner0.name || new URL(partner0.url).host };
  const tPub = Date.now();
  const ex = cfg.exchange; const our = ex.our;
  let eOur = ENGINES[our.engine || 'rusff'];
  const ePar = prep.ePar || ENGINES[partner.engine || 'rusff'];
  const ourHost = new URL(our.url).host; const parHost = new URL(partner.url).host;
  const ourBase = our.url.replace(/\/+$/, '');
  const { tp, readyPar, openPar, partnerAd, extra } = prep;
  let ourPostUrl = prep.ourPostUrl;
  const to = ourTab || new Tabber(cfg.settings.navTimeoutSec * 1000, cfg.settings.lightMode !== false);
  try {
    if (!ourTab) await to.init();
    // движок нашего форума определяем сами (как у партнёров) и запоминаем
    {
      const known = ((await getRuntime()).engines || {})[ourHost];
      let eng = known;
      if (!eng) { try { await to.open(ourBase + '/'); const d = await to.run(detectEngine, {}); eng = d.punbb ? 'rusff' : d.mybb ? 'mybb' : ''; } catch {} if (eng) await patchRuntime({ engines: { ...((await getRuntime()).engines || {}), [ourHost]: eng } }); }
      if (eng && ENGINES[eng]) eOur = ENGINES[eng];
    }
    // 3. реклама партнёра в нашей теме
    if (!ourPostUrl) {
      extra.stage = 'our_post';
      await log(`3/5 Наш форум «${our.name}»: размещаю рекламу «${partner.name}»…`);
      let r;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!dry) await hooks.before(ourHost);
        const so = await sessionCheck(our, eOur, cfg);
        const ready = await openReply(to, { base: ourBase, eng: eOur, threadUrl: our.adThread, label: our.name, cfg, who: our,
          ensure: () => ensureLogin(to, our, eOur, cfg, log), ...so });
        r = ready.status !== 'ready' ? ready : await sendReply(to, ready, { eng: eOur, text: partnerAd, label: our.name, cfg, dry, log });
        if (r.status === 'flood' && !dry && hooks.flood && attempt === 0) {
          await log('    наш форум просит писать реже: увеличиваю паузу и повторяю.', 'warn');
          await hooks.flood(ourHost);
          continue;
        }
        break;
      }
      if (r.status !== 'ok' && r.status !== 'dry_run') return { status: r.status, error: `у нас: ${r.error || ''}`, extra };
      if (!dry) {
        await hooks.after(ourHost);
        const m = our.adThread.match(eOur.tidRe);
        ourPostUrl = isPostLink(r.postUrl) ? r.postUrl : eOur.lastUrl(ourBase, m ? m[1] : '');
        extra.ourPostUrl = ourPostUrl;
        await log(`    размещено у нас: ${ourPostUrl}`, 'ok');
      }
    } else {
      await log(`3/5 пропускаю: у нас уже размещено.`);
    }

    // 4. наша реклама + ссылка на то, где стоит их реклама
    await log(`4/5 Готовлю нашу рекламу…`);
    const vars = { ...cfg.variables, forum_name: partner.name, partner_name: partner.name };
    const tplOur = cfg.templates[our.adTemplate];
    if (tplOur === undefined) return { status: 'error', error: `шаблон нашей рекламы «${our.adTemplate}» не найден`, extra };
    // «Простой» режим (adPlain): код рекламы вставлен как есть, без вариаций и переменных — скобки { } в нём не трогаем
    const first = our.adPlain ? tplOur.trim() : render(tplOur, vars);
    // Несколько листовок: первая — основной шаблон, остальные — our.adsExtra (код как есть). Бот разносит их по очереди.
    const ads = [first, ...(our.adsExtra || []).map((a) => String(a || '').trim())].filter(Boolean);
    let adIdx = 0;
    // короткая подпись листовки: картинка или начало текста
    const adKey = (a) => { const m = String(a).match(/\[img[^\]]*\]\s*([^\[\s]+)/i); return m ? m[1].slice(0, 300) : String(a).replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80); };
    if (ads.length > 1) {
      adIdx = (await getAdRot()) % ads.length;
      // что именно бот видит и берёт: по картинке (или началу текста) каждой листовки, в том порядке, в каком они у него в очереди
      const sig = (a) => { const m = String(a).match(/\[img\]\s*([^\[\s]+)/i); const u = m ? m[1].split('/').slice(-2).join('/') : String(a).replace(/\s+/g, ' ').slice(0, 24); return u; };
      await log(`    листовка ${adIdx + 1} из ${ads.length}: ${sig(ads[adIdx])}  (очередь: ${ads.map(sig).join(' | ')})`);
    }
    extra.adNo = adIdx + 1; extra.adOf = ads.length; extra.ad = adKey(ads[adIdx] || first);
    const ourAd = ads[adIdx] || first;
    let replyTpl = our.replyTemplate || DEFAULT_REPLY;
    if (ads.length > 1) {
      const ft = flyerTemplate(replyTpl, ads, our.url); replyTpl = ft.tpl;
      if (ft.how !== 'ok') await log('    в шаблоне ответа нет места для листовки — подставляю её сама, менять ничего не нужно.');
    }
    const MARK = '\u0001AD\u0001';
    const message = render(replyTpl, { ...vars, our_ad: MARK, partner_ad_link: ourPostUrl || '(ссылка появится после публикации)' }).split(MARK).join(ourAd);
    extra.message = message.slice(0, 400);
    if (ads.length > 1) await log(`    в сообщении: ${message.includes(ourAd) ? 'листовка ' + (adIdx + 1) + ' на месте' : 'ВНИМАНИЕ: выбранной листовки в тексте сообщения нет'}; длина ${message.length} симв.`);

    // 5. отправка у партнёра в уже открытой форме
    extra.stage = 'partner_post';
    await log(`5/5 Размещаю нашу рекламу на «${partner.name}»…`);
    if (!dry) await hooks.before(parHost);
    let r2 = await sendReply(tp, readyPar, { eng: ePar, text: message, label: partner.name, cfg, dry, log, reopen: openPar, threadUrl: prep.threadUrl, needles: ourPostUrl ? [ourPostUrl] : [] });
    // антифлуд у партнёра с коротким интервалом («не менее 5 секунд между двумя сообщениями»): ждём и повторяем один раз
    const fw = r2.status === 'flood' && !dry ? Number(((r2.error || '').match(/(\d+)\s*(?:секунд|сек\b|seconds?)/i) || [])[1] || 0) : 0;
    if (fw > 0 && fw <= 180) {
      await log(`    форум партнёра просит подождать ${fw} с между сообщениями — жду и отправляю ещё раз.`, 'warn');
      await sleep((fw + 4) * 1000);
      const again = await openPar();
      if (again.status === 'ready') r2 = await sendReply(tp, again, { eng: ePar, text: message, label: partner.name, cfg, dry, log, reopen: openPar, threadUrl: prep.threadUrl, needles: ourPostUrl ? [ourPostUrl] : [] });
    }
    const secs = Math.round((Date.now() - prep.started) / 1000);
    extra.seconds = secs; extra.pageLoads = tp.loads + to.loads;
    if (dry) return { status: r2.status === 'dry_run' ? 'dry_run' : r2.status, error: r2.error, extra };
    if (r2.status === 'ok' && ads.length > 1) await setAdRot(adIdx + 1);   // следующая листовка — после той, что только что ушла
    if (r2.status === 'ok') { await hooks.after(parHost); await log(`    готово: страниц ${extra.pageLoads}; подготовка ${Math.round((prep.prepMs || 0) / 1000)} с, публикация ${Math.round((Date.now() - tPub) / 1000)} с (с паузами)`); return { status: 'ok', postUrl: r2.postUrl, extra }; }
    return { status: r2.status, error: `у партнёра: ${r2.error || ''}`, extra };
  } catch (e) {
    return { status: 'error', error: String(e?.message || e), extra };
  } finally {
    await tp.close(); if (!ourTab) await to.close();
  }
}

// Подготовка и публикация подряд (одиночный запуск: кнопки «Проба» и «Обмен»)
export async function executeExchange(partner, cfg, { dry = false, log, hooks, state, discovered, adCache }) {
  const prep = await prepareExchange(partner, cfg, { log, state, discovered, adCache, dry });
  if (prep.status !== 'ready') return { status: prep.status, error: prep.error, extra: prep.extra };
  return publishExchange(prep, partner, cfg, { dry, log, hooks });
}
