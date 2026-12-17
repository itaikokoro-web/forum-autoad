// Пресеты движков. Любой селектор можно переопределить в поле «Свои селекторы (JSON)» у темы.
const rusff = {
  label: 'rusff.me / mybb.ru',
  tidRe: /[?&]id=(\d+)/,
  replyUrl: (b, t) => `${b}/post.php?tid=${t}`,
  lastUrl: (b, t) => `${b}/viewtopic.php?id=${t}&action=last`,
  message: 'textarea[name=req_message]',
  submit: 'input[name=submit], button[name=submit]',
  author: '.post-author, .pa-author a, .pa-author, .postleft dt strong, .post .username',
  errorBox: '#msg .error, .error-box, #punmsg .box, .errorlist, p.error, .info-box .inbox, #msg',
  successUrl: /(pid=\d+|#p\d+|action=last)/,
  loginProbe: "a[href*='action=out']",
  loginForm: 'input[name=req_username], input[name=req_password]',
  loginPath: '/login.php',
  loginUser: 'input[name=req_username]',
  loginPass: 'input[name=req_password]',
  loginSubmit: 'input[name=login], button[name=login], input[type=submit]',
  userBox: '#pun-status, #brdwelcome, #pun-header, #pun-navlinks, #navlinks, header',
  quoteLink: "a[href*='qid=']",
  firstPost: '.post.topicpost, .post.topic-starter, .blockpost, .post',
  codeBlock: '.blockcode pre, .code-box pre, pre',
  forumLinkRe: /viewforum\.php\?id=\d+/,
  topicLinkRe: /viewtopic\.php\?id=\d+/,
};
const mybb = {
  label: 'MyBB (классический)',
  tidRe: /[?&]tid=(\d+)/,
  replyUrl: (b, t) => `${b}/newreply.php?tid=${t}`,
  lastUrl: (b, t) => `${b}/showthread.php?tid=${t}&action=lastpost`,
  message: 'textarea[name=message]',
  submit: 'input[name=submit][value*=Post], input[name=submit], button[name=submit]',
  author: '.post_author .largetext a, .post_author .largetext, .author_information a',
  errorBox: '.error, .pm_alert, .error_message, #inline_errors',
  successUrl: /(pid=\d+|#pid\d+)/,
  loginProbe: "a[href*='action=logout']",
  loginForm: 'input[name=username][type=text], input[name=password]',
  loginPath: '/member.php?action=login',
  loginUser: 'input[name=username]',
  loginPass: 'input[name=password]',
  loginSubmit: 'input[name=submit], input[type=submit]',
  userBox: '#panel, .welcome, #header, header',
  quoteLink: "a[href*='replyto=']",
  firstPost: '#posts .post, .post',
  codeBlock: '.codeblock code, .codeblock pre, .blockcode pre, pre',
  forumLinkRe: /forumdisplay\.php\?fid=\d+/,
  topicLinkRe: /showthread\.php\?tid=\d+/,
};
// ---- Другие движки. Работают только через вкладку (noFast) и с проверкой после отправки (verify): после «Отправить» бот
// перечитывает последнюю страницу темы и ищет своё сообщение. Форум часто лежит не в корне сайта (magismo.org/forum),
// поэтому ссылки на ответ и вход строятся от адреса темы (forumBase).
const phpbb = {
  label: 'phpBB', noFast: true, verify: true,
  tidRe: /viewtopic\.php\?(?:[^#]*&)?t=(\d+)/,
  replyUrl: (b, t) => `${b}/posting.php?mode=reply&t=${t}`,
  lastUrl: (b, t) => `${b}/viewtopic.php?t=${t}`,
  message: 'textarea[name=message]',
  submit: 'input[name=post], button[name=post]',
  author: '.postprofile .username, .postprofile .username-coloured, .author .username, .author .username-coloured',
  errorBox: 'p.error, .error, .alert-error',
  successUrl: /viewtopic\.php\?(?:[^#]*&)?p=\d+|#p\d+/,
  loginProbe: "a[href*='mode=logout']",
  loginForm: 'input[name=username], input[name=password]',
  loginPath: '/ucp.php?mode=login',
  loginUser: 'input[name=username]',
  loginPass: 'input[name=password]',
  loginSubmit: 'input[name=login], button[name=login], input[type=submit]',
  userBox: '#username_logged_in, .header-profile, .navbar, #page-header, header',
  nickSel: '#username_logged_in .username, #username_logged_in .username-coloured, #username_logged_in, .header-profile .username',
  firstPost: '#page-body .post, .post',
  postSel: '#page-body .post, .post',
  codeBlock: '.codebox pre code, .codebox code, .codebox pre, pre',
  forumLinkRe: /viewforum\.php\?(?:[^#"']*&)?f=\d+/,
  topicLinkRe: /viewtopic\.php\?(?:[^#"']*&)?t=\d+/,
  topicList: '.topictitle',
  recentPath: '/search.php?search_id=active_topics',
  pageLinks: '.pagination a, .pagination li a',
  indexPaths: ['/forum/', '/forum/index.php', '/index.php', '/phpBB3/', '/phpbb/'],
};
const smf = {
  label: 'SMF', noFast: true, verify: true,
  tidRe: /[?;&]topic=(\d+)/,
  replyUrl: (b, t) => `${b}/index.php?action=post;topic=${t}.0`,
  lastUrl: (b, t) => `${b}/index.php?topic=${t}.new#new`,
  message: 'textarea[name=message]',
  submit: 'input[name=post], button[name=post], #post_button, input[type=submit][accesskey=s]',
  author: '.poster h4 a, .poster h4',
  errorBox: '.errorbox, #post_error, .noticebox.errorbox, .error',
  successUrl: /topic=\d+\.msg\d+|#msg\d+|[?;&]msg=\d+/,
  loginProbe: "a[href*='action=logout']",
  loginForm: 'input[name=user], input[name=passwrd]',
  loginPath: '/index.php?action=login',
  loginUser: 'input[name=user]',
  loginPass: 'input[name=passwrd]',
  loginSubmit: 'input[type=submit], button[type=submit]',
  userBox: '#top_info, #upshrinkHeader, .user, #header, header',
  nickSel: '#top_info .greeting, .greeting, #top_info .profile_menu_top',
  firstPost: '#forumposts .post_wrapper .inner, #forumposts .post .inner, #forumposts .post',
  postSel: '#forumposts .post_wrapper, #forumposts .windowbg, #forumposts .windowbg2',
  codeBlock: 'code.bbc_code, .bbc_code, pre',
  forumLinkRe: /index\.php\?board=\d+/,
  topicLinkRe: /index\.php\?topic=\d+/,
  topicList: '.subject, span[id^=msg_], .message_index_title, .topic_details',
  recentPath: '/index.php?action=recent',
  pageLinks: '.pagelinks a, .pagesection a',
  indexPaths: ['/forum/', '/forum/index.php', '/index.php'],
};
const xenforo = {
  label: 'XenForo', noFast: true, verify: true,
  tidRe: /\/threads\/(?:[^/?#]*\.)?(\d+)/,
  replyUrl: (b, t) => `${b}/threads/${t}/reply`,
  lastUrl: (b, t) => `${b}/threads/${t}/latest`,
  message: 'textarea[name=message_html], textarea[name=message]',
  submit: '.formButtonGroup button[type=submit], button.button--primary[type=submit], button[type=submit]',
  author: '.message-name .username, .message-userDetails .username',
  errorBox: '.blockMessage--error, .formRow-explain--error, .js-errorOverlay .blockMessage, .overlay-content .blockMessage--error',
  successUrl: /\/(posts\/\d+|threads\/[^#?]*\/post-\d+)|#post-\d+/,
  loginProbe: "a[href*='/logout']",
  loginForm: 'input[name=login], input[name=password]',
  loginPath: '/login/',
  loginUser: 'input[name=login]',
  loginPass: 'input[name=password]',
  loginSubmit: 'button[type=submit], input[type=submit]',
  userBox: '.p-navgroup--member, .p-account, .p-nav, header',
  nickSel: '.p-navgroup-link--user, .p-navgroup--member .username, .p-navgroup--member .p-navgroup-linkText',
  firstPost: 'article.message--post, article.message',
  postSel: 'article.message--post, article.message',
  codeBlock: 'pre.bbCodeCode code, pre.bbCodeCode, .bbCodeBlock--code pre, pre',
  forumLinkRe: /\/forums\/(?:[^/?#"']*\.)?\d+\/?/,
  topicLinkRe: /\/threads\/(?:[^/?#"']*\.)?\d+\/?/,
  topicList: '.structItem-title',
  recentPath: '/whats-new/posts/',
  pageLinks: '.pageNav-page a, .pageNav a',
  indexPaths: ['/forums/', '/forum/'],
};
export const ENGINES = { rusff, mybbru: rusff, mybb, phpbb, smf, xenforo };
export const ENGINE_LABELS = { rusff: 'rusff.me', mybbru: 'mybb.ru', mybb: 'MyBB (классический)', phpbb: 'phpBB', smf: 'SMF', xenforo: 'XenForo' };

// Адрес самого форума по адресу темы: magismo.org/forum/viewtopic.php?t=835 → magismo.org/forum
export function forumBase(url, fallback = '') {
  try {
    const u = new URL(url);
    const p = u.pathname.replace(/\/(viewtopic|viewforum|index|posting|ucp|search|showthread|forumdisplay|newreply|post)\.php$/i, '')
      .replace(/\/(threads|forums|posts|members)\/.*$/i, '').replace(/\/+$/, '');
    return u.origin + p;
  } catch { return (fallback || '').replace(/\/+$/, ''); }
}
// Ссылка на тему без номера страницы и сообщения — для сравнения кандидатов
export function topicKey(href, eng) {
  const m = String(href || '').match(eng.tidRe);
  if (!m) return href;
  if (eng === phpbb) return `${forumBase(href)}/viewtopic.php?t=${m[1]}`;
  if (eng === smf) return `${forumBase(href)}/index.php?topic=${m[1]}.0`;
  if (eng === xenforo) return `${forumBase(href)}/threads/${m[1]}/`;
  return href;
}

export const CAPTCHA_SEL =
  "iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile'], .g-recaptcha, .h-captcha, .cf-turnstile, " +
  "img[src*='captcha' i], input[name*='captcha' i], input[name*='imagestring' i], input[name*='image_verification' i]";

export function guessEngine(host) {
  if (/rusff\.me$/i.test(host)) return 'rusff';
  if (/mybb\.ru$/i.test(host)) return 'mybbru';
  return 'rusff';
}
export function engineFor(job) {
  const e = { ...ENGINES[job.engine || 'rusff'] };
  if (job.overrides) {
    for (const [k, v] of Object.entries(job.overrides)) {
      if (['tidRe', 'successUrl', 'forumLinkRe', 'topicLinkRe'].includes(k)) e[k] = new RegExp(v);
      else if (k === 'replyUrl' || k === 'lastUrl') { const tpl = v; e[k] = (b, t) => tpl.replace('{base}', b).replace('{tid}', t); }
      else e[k] = v;
    }
  }
  return e;
}
