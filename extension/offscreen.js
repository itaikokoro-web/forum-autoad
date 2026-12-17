// Служебный невидимый документ: страницу форума, скачанную без вкладки, подставляем вместо своего содержимого
// (без картинок, стилей и с отключёнными скриптами) и выполняем на ней те же функции разбора, что и во вкладке.
import * as P from './lib/pageprobe.js';

function load(html, url) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  for (const el of doc.querySelectorAll('link, object, embed, video, audio, source')) el.remove();
  for (const el of doc.querySelectorAll('img, input[type=image]')) { el.removeAttribute('srcset'); if (el.getAttribute('src')) { el.setAttribute('data-orig-src', el.getAttribute('src')); el.setAttribute('src', ''); } }
  for (const el of doc.querySelectorAll('iframe, frame')) el.setAttribute('src', 'about:blank#' + (el.getAttribute('src') || ''));
  for (const el of doc.querySelectorAll('[style*="url("]')) el.setAttribute('style', el.getAttribute('style').replace(/url\([^)]*\)/g, 'none'));
  const head = doc.head || doc.documentElement;
  const base = doc.createElement('base'); base.href = url; head.prepend(base);
  document.replaceChild(document.adoptNode(doc.documentElement), document.documentElement);
}

chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (!msg || msg.target !== 'offscreen') return;
  try {
    const fn = P[msg.name];
    if (typeof fn !== 'function') throw new Error('нет функции ' + msg.name);
    load(msg.html, msg.url);
    Promise.resolve(fn(msg.arg)).then((r) => reply({ ok: true, r }), (e) => reply({ ok: false, e: String(e && e.message || e) }));
  } catch (e) { reply({ ok: false, e: String(e && e.message || e) }); }
  return true;
});
