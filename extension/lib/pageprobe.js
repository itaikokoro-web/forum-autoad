// Эти функции выполняются ВНУТРИ страницы форума (chrome.scripting.executeScript).
// Они обязаны быть самодостаточными: никаких ссылок на внешние переменные модуля.

export function probeThread(a) {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const cap = [...document.querySelectorAll(a.captchaSel)].some(vis);
  const cf = /just a moment|checking your browser|attention required/.test((document.title || '').toLowerCase());
  const authors = [...document.querySelectorAll(a.authorSel)].map((e) => e.textContent.trim()).filter(Boolean);
  return {
    url: location.href, title: document.title, captcha: cap || cf, authors,
    loggedIn: !!document.querySelector(a.loginProbe), hasLoginForm: !!document.querySelector(a.loginForm),
  };
}

export function fillForm(a) {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const captcha = [...document.querySelectorAll(a.captchaSel)].some(vis) ||
    /just a moment|checking your browser|attention required/.test((document.title || '').toLowerCase());
  const vis0 = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const cands = [...document.querySelectorAll(a.messageSel)];
  // на странице может быть несколько таких полей (скрытый шаблон, быстрый ответ): берём видимое, иначе то, что в форме с кнопкой
  const ta = cands.find(vis0) || cands.find((el) => el.form && el.form.querySelector('input[type=submit], button[type=submit]')) || cands[0];
  const errEls = [...document.querySelectorAll(a.errorSel)].map((e) => e.innerText.trim()).filter(Boolean);
  if (!ta) {
    return { found: false, captcha, hasLoginForm: [...document.querySelectorAll(a.loginForm)].some((el) => !el.closest('#PRlogin, .prlogin-form, [id*=quick_login], .modal') && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden'), url: location.href, title: document.title,
             error: errEls.join(' | ').slice(0, 500), bodyText: (document.body ? document.body.innerText : '').slice(0, 800) };
  }
  document.querySelectorAll('[data-fa-msg]').forEach((e) => e.removeAttribute('data-fa-msg'));
  ta.setAttribute('data-fa-msg', '1');
  const setVal = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  const form = ta.form || ta.closest('form');
  // то же поле-дубликат в этой же форме (скрытое) тоже заполняем, чтобы форум не взял пустое
  for (const el of [ta, ...(form ? [...form.querySelectorAll(a.messageSel)].filter((x) => x !== ta) : [])]) {
    try { el.focus(); } catch {}
    setVal.call(el, a.text);
    for (const ev of ['input', 'change', 'keyup']) el.dispatchEvent(new Event(ev, { bubbles: true }));
  }
  return { found: true, captcha, url: location.href, visible: vis0(ta) };
}

export function clickSubmit(a) {
  const ta = document.querySelector('[data-fa-msg]');
  const form = ta && (ta.form || ta.closest('form'));
  let b = (form && form.querySelector(a.submitSel)) || document.querySelector(a.submitSel);
  if (!b && form) {   // нестандартная вёрстка: любая кнопка отправки этой формы, но не «Предпросмотр»
    const bs = [...form.querySelectorAll('input[type=submit], button[type=submit], input[type=button], button')]
      .filter((x) => !/предпросм|preview|просмотр|черновик|draft/i.test((x.value || '') + ' ' + (x.textContent || '') + ' ' + (x.name || '')));
    b = bs.find((x) => /отправ|ответ|опубликов|submit|post|send|reply/i.test((x.value || '') + ' ' + (x.textContent || '') + ' ' + (x.name || '')))
      || bs.find((x) => x.type === 'submit');
  }
  if (b) { b.click(); return true; }
  if (form) { try { form.requestSubmit(); } catch { form.submit(); } return true; }
  return false;
}

// Сколько символов сейчас в поле сообщения (проверка перед отправкой)
export function messageLength() {
  const ta = document.querySelector('[data-fa-msg]');
  return ta ? (ta.value || '').length : -1;
}

// Запускается в мире страницы (world: 'MAIN'): визуальные редакторы форума (SCEditor у MyBB, CKEditor, TinyMCE, свои)
// при отправке переписывают поле своим содержимым. Вписываем текст и в них. mode 'type' — «печатаем» как человек.
export function syncEditors(a) {
  const ta = document.querySelector('[data-fa-msg]'); if (!ta) return 'no-field';
  const done = [];
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  try { const $ = window.jQuery; if ($ && $.fn && $.fn.sceditor) { const i = $(ta).sceditor('instance'); if (i && i.val) { i.val(a.text); if (i.updateOriginal) i.updateOriginal(); done.push('sceditor'); } } } catch (e) {}
  try { if (window.sceditor && window.sceditor.instance) { const i = window.sceditor.instance(ta); if (i) { i.val(a.text); if (i.updateOriginal) i.updateOriginal(); done.push('sceditor'); } } } catch (e) {}
  try { if (window.CKEDITOR) for (const k in window.CKEDITOR.instances) { const i = window.CKEDITOR.instances[k]; if (i.element && i.element.$ === ta) { i.setData(a.text); i.updateElement(); done.push('ckeditor'); } } } catch (e) {}
  try { if (window.tinymce && ta.id) { const ed = window.tinymce.get(ta.id); if (ed) { ed.setContent(a.text); ed.save(); done.push('tinymce'); } } } catch (e) {}
  if (a.mode === 'type' && vis(ta)) {   // повтор: «печатаем», чтобы сработали все обработчики форума (счётчики символов и т. п.)
    try { ta.focus(); ta.select(); document.execCommand('insertText', false, a.text); done.push('typed'); } catch (e) {}
  }
  if (!vis(ta)) {   // поле спрятано, а пишут в видимый блок редактора: вписываем и туда
    const form = ta.form || ta.closest('form') || document;
    const ce = [...form.querySelectorAll('[contenteditable=true], [contenteditable=""]')].find(vis);
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
    if (ce && !done.length) { ce.innerHTML = esc(a.text); ce.dispatchEvent(new Event('input', { bubbles: true })); done.push('contenteditable'); }
    if (!done.length) for (const f of form.querySelectorAll('iframe')) {
      try { const b = f.contentDocument && f.contentDocument.body; if (b && (b.isContentEditable || f.contentDocument.designMode === 'on')) { b.innerHTML = esc(a.text); done.push('iframe'); break; } } catch (e) {}
    }
  }
  try { if (window.jQuery) window.jQuery(ta).val(a.text).trigger('input').trigger('keyup').trigger('change'); } catch (e) {}
  if (!ta.value && a.text) ta.value = a.text;
  return done.join(',') || 'plain';
}

export function analyzeResult(a) {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const captcha = [...document.querySelectorAll(a.captchaSel)].some(vis) ||
    /just a moment|checking your browser|attention required/.test((document.title || '').toLowerCase());
  const error = [...document.querySelectorAll(a.errorSel)].map((e) => e.innerText.trim()).filter(Boolean).join(' | ').slice(0, 500);
  const main = ((document.querySelector('#pun-main, #content, main') || document.body || {}).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return { url: location.href, title: document.title, captcha, error, main, hasMessage: !!document.querySelector(a.messageSel),
           bodyText: (document.body ? document.body.innerText : '').slice(0, 800) };
}

// Заполнена ли тема: форумы пишут «максимально допустимое количество сообщений в теме — N» (обычно 2000)
export function readFill() {
  const txt = document.body ? document.body.innerText : '';
  const m = txt.match(/максимально\s+допустимое\s+количество\s+сообщений\s+в\s+теме\s*[—–-]\s*(\d+)/i);
  const nums = [...document.querySelectorAll('.pagelink a, .pagination a')].map((a) => parseInt(a.textContent, 10)).filter((n) => n > 0);
  const pages = nums.length ? Math.max(...nums) : 1;
  const here = document.querySelectorAll('.post').length;
  const cur = Number((location.href.match(/[?&]p=(\d+)/) || [0, 1])[1]) || 1;
  let est = pages <= 1 ? here : (pages - 1) * 30 + (cur === pages ? here : 30);
  const tot = txt.match(/сообщени[йяе]\s+\d+\s*(?:[-–—]\s*\d+\s*)?(?:страниц\S*\s+\d+\s+)?из\s+(\d+)/i);
  const exact = tot ? Number(tot[1]) : 0;
  if (exact) est = exact;
  return { limit: m ? Number(m[1]) : 0, pages, est, exact, title: document.title, posts: here };
}

// Логин и пароль PR-аккаунта, которые форум сам публикует для рекламщиков («PR-аккаунт: логин Реклама, пароль 1234»)
export function findCreds() {
  const txt = (document.body ? document.body.innerText : '').replace(/\u00a0/g, ' ');
  const out = [];
  const passRe = /(?:пароль|пасс|password|pass)\s*[:：=—–-]\s*([^\s,;|]{1,40})/gi;
  let m;
  while ((m = passRe.exec(txt))) {
    const from = Math.max(0, m.index - 260);
    const win = txt.slice(from, m.index + m[0].length + 120);
    if (!/пиар|(^|[^a-zа-я])pr([^a-zа-я]|$)|реклам|piar/i.test(win)) continue;
    const before = txt.slice(from, m.index);
    const lm = [...before.matchAll(/(?:логин|ник(?:нейм)?|имя(?:\s+пользователя)?|login|username|аккаунт|акк)\s*[:：=—–-]\s*([^\n,;|]{1,40}?)\s*(?=\n|,|;|\||$)/gi)];
    const clean = (v) => String(v || '').trim().replace(/^[«"'“]+|[»"'”.,;)]+$/g, '').trim();
    const login = lm.length ? clean(lm[lm.length - 1][1]) : '';
    const pass = clean(m[1]);
    if (login && pass && !/^\*+$/.test(pass)) out.push({ login, pass, ctx: win.replace(/\s+/g, ' ').slice(0, 160) });
  }
  return out;
}

// Движок форума и особые состояния главной страницы
export function detectEngine() {
  // считаем только ссылки на этот же сайт: в рекламных блоках полно ссылок на чужие форумы на других движках
  const q = (sel) => [...document.querySelectorAll(sel)].filter((el) => !el.href || el.host === location.host).length;
  const punbb = q('a[href*="viewtopic.php?id="], a[href*="viewforum.php?id="], #pun, #pun-index, #pun-main');
  const mybb = q('a[href*="showthread.php"], a[href*="forumdisplay.php"], a[href*="member.php?action="], a[href*="newreply.php"]');
  const html = (document.documentElement.outerHTML || '').slice(0, 400000).toLowerCase();
  const phpbb = q('a[href*="viewtopic.php?t="], a[href*="viewtopic.php?f="], a[href*="viewtopic.php?p="], a[href*="viewforum.php?f="], a[href*="ucp.php"], a[href*="memberlist.php"]') + (/phpbb/.test(html) ? 3 : 0);
  const smf = q('a[href*="index.php?board="], a[href*="index.php?topic="], a[href*="index.php?action=profile"], a[href*="action=login"]') + (/smf_scripturl|simple machines|smf_default_theme_url/.test(html) ? 3 : 0);
  const xf = q('[data-xf-init], input[name=_xfToken], html[data-app=public]') + (/\bxf\.|xenforo/.test(html) ? 3 : 0);
  const gen = ((document.querySelector('meta[name=generator]') || {}).content || '').slice(0, 40);
  const main = (document.querySelector('#pun-main') || document.body || {}).innerText || '';
  const txt = document.body ? document.body.innerText : '';
  return {
    punbb, mybb, gen, phpbb, smf, xf,
    empty: /форум\s+пуст|не\s+имеете\s+прав\s+для\s+просмотра\s+этих\s+форумов/i.test(main),
    frozen: /(пиар|реклам\S*)[^.\n]{0,60}(приостановлен|не\s+принима\S*|временно\s+закрыт)|в\s+состоянии\s+заморозки|форум\s+заморож\S*|на\s+заморозке/i.test(txt),
    maint: /профилактик|технически[ех]\s+работ|форум\s+(временно\s+)?(закрыт|недоступен|отключ)|maintenance|board\s+is\s+(closed|unavailable)/i.test(main),
  };
}

// Номер темы на странице, куда привела ссылка на сообщение (viewtopic.php?pid=…)
export function topicIdOnPage() {
  const ids = {};
  for (const a of document.querySelectorAll('a[href*="viewtopic.php?id="], a[href*="post.php?tid="], link[rel=canonical]')) {
    const h = a.getAttribute('href') || '';
    const m = h.match(/(?:viewtopic\.php\?id|post\.php\?tid)=(\d+)/); if (!m) continue;
    const w = /post\.php\?tid/.test(h) || a.closest('.pagelink, .pagination, .linkst, .linksb, #pun-crumbs1, .crumbs') || a.tagName === 'LINK' ? 5 : 1;
    ids[m[1]] = (ids[m[1]] || 0) + w;
  }
  const best = Object.entries(ids).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

// ---- взаимопиар ----

// Состояние сессии на форуме: вошли ли, под каким ником, есть ли форма входа, ссылка «Выход».
export function probeSession(a) {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const captcha = [...document.querySelectorAll(a.captchaSel)].some(vis) ||
    /just a moment|checking your browser|attention required/.test((document.title || '').toLowerCase());
  const logout = document.querySelector(a.loginProbe);
  const boxes = [...document.querySelectorAll(a.userBox)];
  return {
    url: location.href, captcha, loggedIn: !!logout, logoutHref: logout ? logout.href : null,
    hasLoginForm: [...document.querySelectorAll(a.loginForm)].some((el) => !el.closest('#PRlogin, .prlogin-form, [id*=quick_login], .modal') && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden'),
    selfNick: (() => {
      // 1) rusff/mybb.ru: в странице есть служебная переменная UserLogin (у гостя пустая) — самый точный источник
      const js = [...document.scripts].map((x) => x.textContent || '').join('\n');
      const uid = (js.match(/\bUserID\s*=\s*['"]?(\d+)/) || [])[1];
      const ul = (js.match(/\bUserLogin\s*=\s*(['"])((?:\\.|(?!\1).)*)\1/) || [])[2];
      if (ul && uid !== '1') return ul.replace(/\\(.)/g, '$1').trim();
      // 2) «Вы вошли как …» в блоке пользователя
      const st = document.querySelector('#pun-status, #brdwelcome, .welcome, #panel .welcome');
      if (st) { const e = st.querySelector("strong a, a[href*='profile.php'], a[href*='action=profile'], strong"); if (e && !/^(профиль|profile|гость|guest)$/i.test((e.textContent || '').trim())) return (e.textContent || '').trim(); }
      // 2б) phpBB, SMF, XenForo: ник в шапке («Привет, Ник», «Выход [ Ник ]»)
      if (a.nickSel) { const e = document.querySelector(a.nickSel); const tx = e ? (e.innerText || e.textContent || '').replace(/^(привет|hello|hi)[,!\s]+/i, '').replace(/[!.]+$/, '').trim() : ''; if (tx && tx.length <= 40) return tx; }
      // 3) первая ссылка на профиль в шапке, кроме пункта меню «Профиль»
      for (const b of boxes) for (const l of b.querySelectorAll("a[href*='profile.php'], a[href*='action=profile']")) {
        const tx = (l.textContent || '').trim(); if (tx && !/^(мой\s+)?(профиль|profile)$/i.test(tx)) return tx;
      }
      return '';
    })(),
    // ник найден: точное совпадение с текстом ссылки на профиль или целым словом в блоке пользователя (не подстрокой: «Реклама» в меню ≠ ник «Реклама»)
    nickFound: [a.nick, a.nick2].filter(Boolean).some((nk) => {
      const n = String(nk).trim().toLowerCase(); if (!n) return false;
      const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stat = [...document.querySelectorAll('#pun-status, #brdwelcome, .welcome' + (a.nickSel ? ', ' + a.nickSel : ''))].map((b) => b.innerText || b.textContent || '').join('\n').toLowerCase();
      const inBox = !!stat && new RegExp('(^|[^0-9a-zа-яё_])' + esc + '([^0-9a-zа-яё_]|$)', 'i').test(stat);
      return inBox || [...document.querySelectorAll("a[href*='profile.php'], a[href*='action=profile'], a[href*='usercp'], a[href*='user'], a[href*='viewprofile'], a[href*='/members/']")]
        .some((l) => (l.textContent || '').trim().toLowerCase() === n);
    }),
    title: document.title,
  };
}

export function fillLogin(a) {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  document.querySelectorAll('[data-fa-pass]').forEach((e) => e.removeAttribute('data-fa-pass'));
  let u = document.querySelector(a.userSel), p = document.querySelector(a.passSel);
  if (!u || !p) {   // нестандартная форма входа: видимое поле пароля и текстовое поле перед ним в той же форме
    p = [...document.querySelectorAll('input[type=password]')].find(vis) || null;
    const f = p && (p.form || p.closest('form'));
    if (f) { const ins = [...f.querySelectorAll('input[type=text], input[type=email], input:not([type])')].filter(vis); u = ins.filter((x) => x.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || ins[0] || null; }
  }
  if (!u || !p) return false;
  p.setAttribute('data-fa-pass', '1');
  for (const [el, v] of [[u, a.user], [p, a.pass]]) {
    el.focus(); el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const remember = document.querySelector("input[name=save_pass], input[name=remember], input[name=rememberme]");
  if (remember && remember.type === 'checkbox') remember.checked = true;
  return true;
}

// Кнопка «PR-вход»: на форумах называется по-разному («PR-вход», «pr», «Реклама»…), но обычно это ссылка javascript://
// в меню для гостей. Приоритет: своё название кнопки > явное «PR-вход» > короткое «pr/реклама/пиар» у javascript-ссылки.
export function findPrButton(a) {
  const strong = new RegExp(a.re, 'i');
  const weak = /(^|[^a-zа-яё])(pr|пр|пиар|реклам[а-яё]*|ads?|партн[а-яё]*|взаимн[а-яё]*)([^a-zа-яё]|$)/i;
  const custom = (a.custom || '').trim().toLowerCase();
  const vis = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
  document.querySelectorAll('[data-autoad-pr]').forEach((e) => e.removeAttribute('data-autoad-pr'));
  const list = [];
  // 1) по устройству: стандартный плагин PR-входа rusff (PR['in_1'](), пункт меню navpr_1) и формы prlogin (MyBB).
  //    Надпись может быть любой («adv.», «Реклама», картинка), кнопка может прятаться в выпадающем меню.
  for (const el of document.querySelectorAll("a[onclick], button, input[type=submit], input[type=button], li[id^=navpr_] a, li[id^=navprlogin] a, .pr-li a")) {
    const oc = el.getAttribute('onclick') || '';
    const form = el.form || el.closest('form');
    const struct = /\bPR\s*\[\s*['"]in_?\d*['"]\s*\]\s*\(|\bPR\.in_?\d*\s*\(|\bPr_?Login\s*\(|\bpr_?login\s*\(/i.test(oc) || !!el.closest('li[id^=navpr_], li[id^=navprlogin], .pr-li')
      || /prlogin|pr-login|pr_login/i.test((el.className || '') + ' ' + (el.id || '') + ' ' + (form ? (form.className || '') + ' ' + (form.id || '') : ''))
      || !!(form && form.querySelector('input[name=action][value=prlogin]'));
    if (!struct || el.closest('#PRlogin')) continue;
    const label = ((el.value || '') + ' ' + (el.textContent || '') + ' ' + (el.title || '') + ' ' + ((el.querySelector('img') || {}).alt || '')).replace(/\s+/g, ' ').trim() || 'PR-вход';
    // у плагина бывает несколько кнопок: «PR-вход» и «Читать»/«Читатель» (аккаунт только для чтения) — нам нужна первая
    let sc = 90;
    if (/(^|[^a-zа-яё])(pr|пр|пиар|реклам|adv|вход)/i.test(label)) sc += 8;
    if (/читат|читалк|reader|гост|guest|наблюд|просмотр|read\b/i.test(label)) sc -= 70;
    const num = (oc.match(/in_?(\d+)/) || [0, 1])[1]; sc -= Math.min(5, Number(num) - 1);
    if (custom && label.toLowerCase().includes(custom)) sc = 100;
    list.push({ el, label: label.slice(0, 40), sc, len: label.length });
  }
  // пункты меню без ссылки (Angular/Vue-шапки: <li><span>PR LOGIN</span></li>) — только с явной надписью про PR-вход
  const menuItems = [...document.querySelectorAll('li, span, div')].filter((el) => el.children.length <= 2 && !el.closest('a, button')
    && strong.test((el.textContent || '').replace(/\s+/g, ' ').trim()) && (el.textContent || '').trim().length <= 30
    && !el.querySelector('a[href]:not([href^="javascript"]):not([href="#"]), button'));
  for (const el of [...document.querySelectorAll("a, button, input[type=button], input[type=submit], [role=button], [onclick]"), ...menuItems]) {
    const label = ((el.value || '') + ' ' + (el.textContent || '') + ' ' + (el.title || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
    if (!label || label.length > 60) continue;
    const hidden = !vis(el);   // кнопка может сидеть в свёрнутом меню: такую берём, только если надпись явно про PR-вход
    if (hidden && !(strong.test(label) || (custom && label.toLowerCase().includes(custom)))) continue;
    if (el.closest('.post, .postmsg, .post-content, #pun-main .forum, .tclcon')) continue;
    const href = (el.getAttribute('href') || '').trim();
    const js = /^javascript:/i.test(href) || href === '#' || href === '' || el.hasAttribute('onclick');
    let sc = 0;
    if (custom && label.toLowerCase().includes(custom)) sc = 100;
    else if (strong.test(label)) sc = 50;
    else if (js && weak.test(label)) sc = 30;
    if (sc) list.push({ el, label, sc, len: label.length });
  }
  if (!list.length) return null;
  list.sort((x, y) => y.sc - x.sc || x.len - y.len);
  const b = list[0]; b.el.setAttribute('data-autoad-pr', '1');
  return { label: b.label, href: b.el.href || null, tag: b.el.tagName.toLowerCase(), alt: list.slice(1, 4).map((x) => x.label) };
}
export function clickPrButton() {
  const el = document.querySelector('[data-autoad-pr]'); if (!el) return false;
  el.click(); return true;
}

// Отправка формы входа: берём кнопку именно из формы с полем пароля (а не первую кнопку на странице, напр. поиск)
export function submitLogin(a) {
  const p = document.querySelector('[data-fa-pass]') || document.querySelector(a.passSel); if (!p) return 'no-pass-field';
  const form = p.form || p.closest('form'); if (!form) return 'no-form';
  const btn = form.querySelector(a.submitSel) || form.querySelector("input[type=submit], button[type=submit], button:not([type])");
  if (btn) { btn.click(); return 'clicked'; }
  try { form.requestSubmit(); return 'requestSubmit'; } catch { form.submit(); return 'submit'; }
}

// Что показал сайт после попытки входа (для диагностики)
export function readLoginResult() {
  const err = [...document.querySelectorAll('.error, .error-box, #pun-main .info, .msg, #msg, .infldset, .pun .block')]
    .map((e) => (e.innerText || '').trim()).filter(Boolean).join(' | ').replace(/\s+/g, ' ').slice(0, 300);
  return { url: location.href, title: document.title, text: err || (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 300) };
}

// Ссылки на странице, чей адрес подходит под regex; возвращает абсолютный href и текст.
export function collectLinks(a) {
  const re = new RegExp(a.hrefRe);
  const rowNames = (el) => {
    const tr = el.closest('tr, .forum, li.forum, li.row, .node, .structItem');
    const f = tr && tr.querySelector("a[href*='viewforum.php'], a[href*='forumdisplay.php'], a[href*='forum-'], a[href*='?board='], a[href*='/forums/']");
    if (!f || f === el) return '';
    const names = [...tr.querySelectorAll('a[href]')].filter((x) => x.href === f.href).map((x) => (x.textContent || '').trim().replace(/\s+/g, ' ')).filter(Boolean);
    return [...new Set(names)].join(' | ');
  };
  const out = [], seen = new Set();
  // within: только ссылки из списка тем раздела (без меню и шапки форума, которые повторяются на каждой странице)
  let scope = [...document.querySelectorAll('a[href]')];
  if (a.within) { const inList = scope.filter((el) => el.closest(a.within)); if (inList.some((el) => re.test(el.href))) scope = inList; }
  for (const el of scope) {
    if (!re.test(el.href)) continue;
    const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
    if (!text) continue;
    // одна и та же ссылка дважды: «Obiter Dictum» и подпись «обмен рекламными листовками» — запоминаем оба названия
    if (seen.has(el.href)) { const o = out.find((x) => x.href === el.href); if (o && o.text !== text && !(o.alt || '').includes(text)) o.alt = ((o.alt ? o.alt + ' | ' : '') + text).slice(0, 200); continue; }
    seen.add(el.href);
    const row = el.closest('.tclcon, tr, li, .topic, .forum, dl.row-item, .structItem, div.windowbg');
    const cell = el.closest('.tclcon, .forum-desc, .forumdesc, td, li');
    const ctx = cell ? (cell.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 220) : '';
    // короткие пометки в строке раздела: «# реклама», «[пиар]» (часто вне блока описания)
    const tr0 = el.closest('tr, .forum, li.forum, li.row, .node, .structItem');
    const tags = tr0 ? [...tr0.querySelectorAll('b, strong, em, i, small, sup, span, .forum-tag, .tag')]
      .filter((t) => !t.closest('a') && !t.matches('.acchide, .byuser, .datetime, .lastpost') && !t.closest('[class*=lastpost], .tcr, .tc2, .tc3'))
      .map((t) => (t.textContent || '').replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 2 && x.length <= 30).join(' | ').slice(0, 160) : '';
    out.push({ href: el.href, text, ctx, tags,
      last: !!el.closest("[class*=lastpost], [class*=last-post], [class*=lastPost], .tcr, .news-item, [class*=news], .node-extra"),
      closed: !!(row && (row.matches('.iclosed, [class*=closed], [class*=locked]') || row.querySelector('.closedatafield, [class*=closed], .iclosed, [class*=locked], .structItem-status--locked'))),
      // название раздела в той же строке главной: ссылка «последнее сообщение» в строке раздела «Реклама»
      // название раздела в строке (со всеми подписями той же ссылки: «Obiter Dictum | обмен рекламными листовками»)
      rowName: rowNames(el).slice(0, 160),
      rowHead: (() => { const n = rowNames(el); return n ? (n.slice(0, 160) + (tags ? ' ' + tags : '')) : ''; })(),
      page: /^\d+$/.test(text) || /[?&]p=\d+/.test(el.href) && /^\d+$/.test(text) });
  }
  return out;
}

// Блоки кода в первом сообщении темы (то, что форум показывает как «Код:»). Ничего не цитируем: текст берётся прямо со страницы.
export function readCodeBlocks(a) {
  const post = document.querySelector(a.firstPostSel);
  if (!post) return { noPost: true, blocks: [], diag: { title: document.title, url: location.href, ready: document.readyState } };
  const seen = new Set(); const blocks = []; const quoted = [];
  const diag = { title: document.title, url: location.href, ready: document.readyState, postId: post.id || '', pre: post.querySelectorAll('pre').length };
  const take = (el, into) => {
    const text = (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (text && !seen.has(text)) { seen.add(text); into.push(text); }
  };
  for (const el of post.querySelectorAll(a.codeSel)) {
    if (el.closest('.sig, .post-sig')) continue;
    const q = el.closest('.quotebox, .quote-box, blockquote');
    // в цитате — обычно чужая реклама; но некоторые форумы оформляют свой код рамкой-цитатой: держим такие отдельно
    if (q && !q.closest('.spoiler-box, [class*=spoiler], .hide-box')) { take(el, quoted); continue; }
    take(el, blocks);
  }
  // «ленивые» спойлеры rusff/mybb: содержимое лежит в <script type="text/html"> и появляется только после клика
  for (const sc of post.querySelectorAll('script')) {
    const src = sc.textContent || '';
    if (!/<pre|code-box|blockcode/i.test(src)) continue;
    const tpl = document.createElement('template'); tpl.innerHTML = src;
    for (const el of tpl.content.querySelectorAll('pre')) {
      const text = (el.textContent || '').replace(/\u00a0/g, ' ').trim();
      if (text && !seen.has(text)) { seen.add(text); blocks.push(text); }
    }
    diag.lazy = (diag.lazy || 0) + 1;
  }
  // кнопки «получить код» со скриптом форума: код лежит в data-атрибутах (data-code / data-bbcode / data-img)
  if (!blocks.length && !quoted.length) {
    for (const el of post.querySelectorAll('[data-code], [data-bbcode], [data-copy], [data-img]')) {
      const raw = el.getAttribute('data-code') || el.getAttribute('data-bbcode') || el.getAttribute('data-copy') || '';
      const img = el.getAttribute('data-img') || '';
      const text = raw.trim() || (img ? `[url=${location.origin}/][img]${img}[/img][/url]` : '');
      if (text && !seen.has(text)) { seen.add(text); blocks.push(text); }
    }
    if (blocks.length) diag.dataCodes = blocks.length;
  }
  // кнопка «Взаимная реклама» / «Скопировать код» со скриптом форума: шаблоны рекламы лежат в data-атрибуте скрипта
  // (например <script src="rift-pr.js" data-templates='["[url=…]…"]'>) и по нажатию копируются в буфер обмена
  if (!blocks.length && !quoted.length) {
    for (const sc of document.querySelectorAll('script')) for (const at of sc.getAttributeNames()) {
      if (!/^data-/.test(at)) continue;
      const v = sc.getAttribute(at) || ''; if (!/\[url|\[img/i.test(v)) continue;
      let arr; try { const j = JSON.parse(v); arr = Array.isArray(j) ? j : typeof j === 'string' ? [j] : Object.values(j || {}); } catch { arr = [v]; }
      for (const x of arr) if (typeof x === 'string') { const tx = x.replace(/\u00a0/g, ' ').trim(); if (tx && !seen.has(tx)) { seen.add(tx); blocks.push(tx); } }
    }
    if (blocks.length) diag.scriptTemplates = blocks.length;
  }
  return { noPost: false, blocks, quoted, diag };
}

// Ссылка «Цитировать» первого поста на странице.
export function firstQuoteHref(a) {
  const el = document.querySelector(a.quoteSel);
  return el ? el.href : null;
}

export function readField(a) {
  const el = document.querySelector(a.sel);
  return el ? el.value : null;
}

// Запускается в мире страницы (world: 'MAIN'). Последний способ достать код рекламы: нажать кнопки «Взаимная реклама» /
// «Скопировать код» в первом сообщении и перехватить то, что скрипт форума кладёт в буфер обмена. Окна alert при этом глушим.
export async function captureCopyButtons(a) {
  const post = document.querySelector(a.firstPostSel) || document;
  const got = [];
  const keep = (t) => { t = String(t || '').trim(); if (t && !got.includes(t)) got.push(t); };
  const origWrite = navigator.clipboard && navigator.clipboard.writeText;
  const origExec = document.execCommand.bind(document);
  const origAlert = window.alert;
  try {
    if (navigator.clipboard) navigator.clipboard.writeText = async (t) => { keep(t); };
    document.execCommand = (cmd, ...rest) => { if (/^copy$/i.test(cmd)) { const el = document.activeElement; keep((el && (el.value || el.innerText)) || String(window.getSelection())); return true; } return origExec(cmd, ...rest); };
    window.alert = () => {};
    const btns = [...post.querySelectorAll('a, button, input[type=button], [onclick], [role=button]')].filter((b) => {
      const tx = ((b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.title || '')).trim();
      if (!/взаимн|реклам|скопир|копир|код|copy/i.test(tx)) return false;
      const h = b.getAttribute('href');
      return !h || h === '#' || /^javascript:/i.test(h);   // настоящие ссылки не нажимаем: они уводят со страницы
    }).slice(0, 3);
    for (const b of btns) { try { b.click(); } catch (e) {} await new Promise((r) => setTimeout(r, 400)); }
  } finally {
    if (navigator.clipboard && origWrite) navigator.clipboard.writeText = origWrite;
    document.execCommand = origExec; window.alert = origAlert;
  }
  // скрипт мог дописать ссылку «[url=…]Взаимная реклама[/url]» на пост — для нашей темы она не нужна
  return got.map((t) => t.replace(/\n*\[url=[^\]]*\](взаимная\s+реклама|ваша\s+реклама)\[\/url\]\s*$/i, '').trim()).filter((t) => /\[url|\[img/i.test(t));
}

// Форма ответа для отправки без вкладки: адрес, способ, все поля (включая скрытые служебные), имя поля сообщения
// и кнопка отправки. Капчу здесь считаем по наличию элемента: увидеть её без вкладки нельзя — тогда отправляем во вкладке.
export function formExtract(a) {
  const cands = [...document.querySelectorAll(a.messageSel)];
  const ta = cands.find((el) => el.form && el.form.querySelector('input[type=submit], button[type=submit], button:not([type])')) || cands[0];
  const errors = [...document.querySelectorAll(a.errorSel)].map((e) => (e.textContent || '').trim()).filter(Boolean).join(' | ').slice(0, 500);
  const captcha = !!document.querySelector(a.captchaSel) || !!document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], [class*="captcha" i], [id*="captcha" i], input[name*="captcha" i]');
  if (!ta) return { found: false, captcha, errors, title: document.title, bodyText: (document.body ? document.body.textContent : '').replace(/\s+/g, ' ').slice(0, 600) };
  const form = ta.form || ta.closest('form');
  if (!form) return { found: false, captcha, errors, noForm: true };
  const fields = [];
  for (const el of form.querySelectorAll('input, select, textarea')) {
    if (!el.name || el.disabled) continue;
    const type = (el.type || '').toLowerCase();
    if (el === ta || (el.tagName === 'TEXTAREA' && el.name === ta.name)) continue;
    if (['submit', 'button', 'image', 'reset', 'file'].includes(type)) continue;
    if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
    if (el.tagName === 'SELECT') { const o = el.querySelector('option[selected]') || el.querySelector('option'); if (o) fields.push([el.name, o.value ?? o.textContent]); continue; }
    fields.push([el.name, el.tagName === 'TEXTAREA' ? el.textContent : (el.getAttribute('value') ?? (type === 'checkbox' || type === 'radio' ? 'on' : ''))]);
  }
  const subs = [...form.querySelectorAll('input[type=submit], button[type=submit], button:not([type])')]
    .filter((x) => !/предпросм|preview|просмотр|черновик|draft/i.test((x.value || '') + ' ' + (x.textContent || '') + ' ' + (x.name || '')));
  const sub = form.querySelector(a.submitSel) || subs.find((x) => /отправ|ответ|опубликов|submit|post|send|reply/i.test((x.value || '') + ' ' + (x.textContent || '') + ' ' + (x.name || ''))) || subs[0] || null;
  const here = a.pageUrl || location.href;
  const action = new URL(form.getAttribute('action') || here, here).href;
  return { found: true, captcha, errors, action, method: (form.getAttribute('method') || 'get').toLowerCase(), enctype: form.getAttribute('enctype') || '',
    acceptCharset: form.getAttribute('accept-charset') || '', msgName: ta.name, fields, submit: sub && sub.name ? [sub.name, sub.value || sub.textContent.trim()] : null,
    hasLoginForm: !!document.querySelector(a.loginForm) };
}

// Раздел, в котором лежит открытая тема: последняя ссылка на раздел в «хлебных крошках» («Форум » Реклама » …»).
export function topicSectionOnPage() {
  const links = [...document.querySelectorAll('#pun-crumbs1 a, #pun-crumbs2 a, .crumbs a, .navigation a, .breadcrumb a, .linkst a, #nav-breadcrumbs a, .navigate_section a, .linktree a, .p-breadcrumbs a')]
    .filter((a) => /viewforum\.php|forumdisplay\.php|\/forum-\d+|\/f\d+-|[?;&]board=|\/forums\/[^/]*\d/.test(a.getAttribute('href') || ''));
  const a = links.pop();
  return a ? (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
}

// Ссылки из первого сообщения на отдельную тему с кодом рекламы («Код нашей рекламы» → viewtopic.php?id=6121):
// так делают форумы, где код лежит в закрытой теме, а листовки оставляют в другой.
export function codeTopicLinks(a) {
  const post = document.querySelector(a.firstPostSel);
  if (!post) return [];
  const here = new URL(a.pageUrl || location.href);
  const curId = here.searchParams.get('id') || here.searchParams.get('tid') || here.searchParams.get('t') || '';
  const out = [];
  for (const el of post.querySelectorAll('a[href]')) {
    if (el.closest('.sig, .post-sig')) continue;
    let u; try { u = new URL(el.getAttribute('href'), here.href); } catch { continue; }
    if (u.host.replace(/^www\./, '') !== here.host.replace(/^www\./, '')) continue;
    if (!/viewtopic\.php\?(.*&)?(id|pid|t|p)=\d+|showthread\.php|\/topic-\d+|\/t\d+-|[?;&]topic=\d+|\/threads\//.test(u.href)) continue;
    const id = u.searchParams.get('id') || u.searchParams.get('tid') || u.searchParams.get('t') || '';
    if (id && id === curId) continue;
    const tx = ((el.textContent || '') + ' ' + (el.title || '')).replace(/\s+/g, ' ').trim();
    if (!/код|реклам|листовк|баннер|пиар/i.test(tx) || /баннерообмен|правил|партн/i.test(tx)) continue;
    if (!out.includes(u.href)) out.push(u.href);
    if (out.length >= 2) break;
  }
  return out;
}

// Заголовок открытой темы (h1 / заголовок страницы). Самодостаточная функция для chrome.scripting.
export function topicTitleOnPage(arg) {
  const q = (sel) => { const e = document.querySelector(sel); return e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : ''; };
  // на странице ответа (post.php, newreply.php) в заголовке стоит название раздела, а не темы: берём тему из «хлебных крошек»
  if (/\/(post|newreply|posting)\.php/i.test(location.pathname) || /action=post/.test(location.search) || /\/threads\/[^/]+\/reply/.test(location.pathname)) {
    const t = [...document.querySelectorAll('#pun-crumbs1 a, #pun-crumbs2 a, .crumbs a, .navigation a, .breadcrumb a, .linkst a, #nav-breadcrumbs a, .navigate_section a, .linktree a, .p-breadcrumbs a')].filter((x) => /viewtopic\.php|showthread\.php|[?;&]topic=|\/threads\//.test(x.getAttribute('href') || '')).pop();
    return t ? (t.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  // rusff/mybb.ru: #pun-main h1 — название темы (#pun-title h1 — это название форума, его не берём)
  const h = q('#pun-main h1 span') || q('#pun-main h1') || q('.navigation .active') || q('#topic-title') || q('h1.topic-title')
    || q('h2.topic-title') || q('h2.display_title') || q('#top_subject') || q('h1.p-title-value');
  if (h) return h;
  // запасной вариант: заголовок вкладки без названия самого форума
  const sites = [q('#pun-title h1'), (document.querySelector('meta[property="og:site_name"]') || {}).content, (arg && arg.site) || ''].filter(Boolean);
  if (!sites.length) return '';   // не знаем, где в заголовке название форума, — не гадаем
  let t = document.title || '';
  const orig = t;
  for (const s of sites) t = t.split(s).join(' ');
  if (t === orig) return '';   // название форума в заголовке не нашлось — не гадаем
  t = t.replace(/^[\s\-–—|»«:]+|[\s\-–—|»«:]+$/g, '').trim();
  return t;
}

// Ссылка на последнюю страницу темы (по номерам страниц), чтобы проверить, появилось ли наше сообщение
export function lastPageHref(a) {
  const ls = [...document.querySelectorAll(a.pageSel || '.pagination a, .pagelink a, .pagelinks a, .pageNav a')]
    .map((x) => ({ n: parseInt((x.textContent || '').trim(), 10), href: x.href })).filter((x) => x.n > 0 && x.href);
  if (!ls.length) return location.href;
  return ls.sort((x, y) => y.n - x.n)[0].href;
}

// Наше сообщение на странице: ищем с конца сообщение, где есть уникальная часть текста (ссылка на рекламу партнёра у нас)
export function findOwnPost(a) {
  const posts = [...document.querySelectorAll(a.postSel)];
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').toLowerCase();
  const needles = (a.needles || []).map(norm).filter((x) => x.length >= 8);
  for (let i = posts.length - 1; i >= 0; i--) {
    const p = posts[i];
    const txt = norm(p.innerText) + ' ' + [...p.querySelectorAll('a[href]')].map((x) => norm(x.href)).join(' ');
    if (!needles.some((n) => txt.includes(n))) continue;
    const id = p.id || (p.querySelector('[id^=p], [id^=msg], [id^=post]') || {}).id || '';
    const perma = p.querySelector('a[href*="#p"], a[href*="?p="], a[href*="msg="], a[href*="/posts/"], a[href*="post-"], a.permalink');
    return { found: true, url: perma ? perma.href : (id ? location.href.split('#')[0] + '#' + id : location.href), author: ((p.querySelector(a.authorSel || '.username') || {}).textContent || '').trim() };
  }
  return { found: false, posts: posts.length };
}

// Свой ник, когда шапка форума его не показывает (своё оформление, как у Rift): открываем свой профиль и читаем имя там
export async function resolveSelfNick() {
  const as = [...document.querySelectorAll('a[href]')];
  const link = as.find((a) => /^(мой\s+)?(профиль|profile|my profile)$/i.test((a.textContent || '').trim()))
    || as.find((a) => /member\.php\?action=profile(?![^#]*uid=)|\/account\/?$|ucp\.php\?i=ucp_profile/.test(a.getAttribute('href') || ''));
  if (!link) return '';
  try {
    const r = await fetch(link.href, { credentials: 'include' });
    const b = await r.arrayBuffer(); const ct = r.headers.get('content-type') || '';
    let cs = (ct.match(/charset=([\w-]+)/i) || [])[1];
    if (!cs) cs = (new TextDecoder('latin1').decode(b.slice(0, 3000)).match(/charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
    const d = new DOMParser().parseFromString(new TextDecoder(cs).decode(b), 'text/html');
    for (const sel of ['.largetext strong', 'span.largetext', '#viewprofile h2 span', '#profile-name', 'h1.memberHeader-name', '.memberHeader-name', '#username_logged_in .username', '.profile-name']) {
      const e = d.querySelector(sel); const t = e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : '';
      if (t && t.length <= 40 && !/^(профиль|profile)$/i.test(t)) return t;
    }
    const m = (d.title || '').match(/(?:профиль(?:\s+пользователя)?|profile(?:\s+of)?)\s*[:\-–—]?\s*([^|\-–—]{1,40})\s*$/i);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}
