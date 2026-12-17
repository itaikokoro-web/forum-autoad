// «Страница без вкладки»: скачиваем HTML форума запросом (с куками вашего Chrome) и разбираем его в служебном
// невидимом документе. Интерфейс как у Tabber (open/run), поэтому функции разбора работают и тут, и во вкладке.
let creating = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  if (!creating) creating = chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'Разбор страниц форумов без открытия вкладок' })
    .catch((e) => { if (!/single offscreen|already/i.test(String(e?.message || e))) throw e; })
    .finally(() => { creating = null; });
  await creating;
}

export function charsetOf(ct, html) {
  const m = /charset=["']?([\w-]+)/i.exec(ct || '') || /<meta[^>]+charset=["']?([\w-]+)/i.exec((html || '').slice(0, 4000));
  const c = (m ? m[1] : 'utf-8').toLowerCase();
  return /1251|cp-?1251/.test(c) ? 'windows-1251' : /koi8/.test(c) ? 'koi8-r' : 'utf-8';
}
async function decode(resp) {
  const buf = new Uint8Array(await resp.arrayBuffer());
  const head = new TextDecoder('latin1').decode(buf.slice(0, 4000));
  const cs = charsetOf(resp.headers.get('content-type'), head);
  return { html: new TextDecoder(cs).decode(buf), charset: cs };
}

// Форумы проверяют, откуда пришла форма (Referer/Origin). Запрос расширения идёт без них — подставляем адрес формы.
let refSeq = 0;
async function setReferer(url, referer) {
  const id = 900000000 + (Date.now() % 1e6) * 10 + (refSeq++ % 10);
  const esc = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id, priority: 3,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: referer }, { header: 'origin', operation: 'set', value: new URL(referer).origin }] },
      condition: { regexFilter: '^' + esc + '$', tabIds: [chrome.tabs.TAB_ID_NONE], resourceTypes: ['xmlhttprequest', 'other'] } }] });
    return id;
  } catch { return 0; }
}

export class FetchPage {
  constructor(timeoutMs = 30000) { this.timeoutMs = timeoutMs; this.loads = 0; this.html = ''; this.url = ''; this.charset = 'utf-8'; this.status = 0; }
  async request(url, init = {}) {
    this.loads++;
    const { referer, ...rest } = init;
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), this.timeoutMs);
    const ruleId = referer ? await setReferer(url, referer) : 0;
    try {
      const r = await fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store', ...rest, signal: ctl.signal });
      const d = await decode(r);
      Object.assign(this, { html: d.html, charset: d.charset, url: r.url || url, status: r.status, lastUrl: url });
      return this;
    } finally { clearTimeout(tm); if (ruleId) chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {}); }
  }
  async open(url) { await this.request(url); if (this.status >= 400) throw new Error(`страница ответила ${this.status}`); }
  async run(func, arg, world) {
    if (world === 'MAIN') throw new Error('без вкладки скрипты страницы недоступны');
    await ensureOffscreen();
    const a = arg && typeof arg === 'object' ? { ...arg, pageUrl: this.url } : arg;
    const res = await chrome.runtime.sendMessage({ target: 'offscreen', html: this.html, url: this.url, name: func.name, arg: a });
    if (!res || !res.ok) throw new Error('разбор страницы: ' + (res && res.e || 'нет ответа'));
    return res.r;
  }
}

// Кодирование значения формы в кодировке страницы (форумы на windows-1251 ждут именно её)
let cp1251 = null;
function encMap() {
  if (cp1251) return cp1251;
  cp1251 = new Map(); const dec = new TextDecoder('windows-1251');
  for (let b = 0x80; b <= 0xff; b++) { const ch = dec.decode(new Uint8Array([b])); if (ch !== '\ufffd') cp1251.set(ch, b); }
  return cp1251;
}
export function encodeBytes(str, charset) {
  if (charset !== 'windows-1251') return new TextEncoder().encode(str);
  const map = encMap(); const out = [];
  for (const ch of str.replace(/\r?\n/g, '\r\n')) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (map.has(ch)) out.push(map.get(ch));
    else for (const x of `&#${c};`) out.push(x.charCodeAt(0));   // так же поступает браузер с символами вне кодировки
  }
  return new Uint8Array(out);
}
const pct = (bytes) => { let s = ''; for (const b of bytes) { const ch = String.fromCharCode(b); s += /[A-Za-z0-9*\-._]/.test(ch) ? ch : b === 0x20 ? '+' : '%' + b.toString(16).toUpperCase().padStart(2, '0'); } return s; };

// Тело запроса формы: urlencoded или multipart
export function formBody(fields, enctype, charset) {
  if (/multipart/i.test(enctype || '')) {
    const boundary = '----VoronForm' + Math.random().toString(16).slice(2);
    const parts = []; const enc = (s) => encodeBytes(s, charset);
    for (const [k, v] of fields) {
      parts.push(enc(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n`), enc(String(v)), enc('\r\n'));
    }
    parts.push(enc(`--${boundary}--\r\n`));
    const len = parts.reduce((n, p) => n + p.length, 0); const body = new Uint8Array(len); let o = 0;
    for (const p of parts) { body.set(p, o); o += p.length; }
    return { body, type: `multipart/form-data; boundary=${boundary}` };
  }
  return { body: fields.map(([k, v]) => pct(encodeBytes(k, charset)) + '=' + pct(encodeBytes(String(v), charset))).join('&'), type: 'application/x-www-form-urlencoded' };
}
