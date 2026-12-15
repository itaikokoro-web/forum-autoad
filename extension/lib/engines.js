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
export const ENGINES = { rusff, mybbru: rusff, mybb };
export const ENGINE_LABELS = { rusff: 'rusff.me', mybbru: 'mybb.ru', mybb: 'MyBB (классический)' };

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
