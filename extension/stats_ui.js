// Вкладка «Статистика» и карточка «Итоги года». Все расчёты — из журнала этого браузера.
import { getHistory, getRuntime, getConfig, hostOf } from './lib/store.js';
import { computeStats, yearSummary, summaryYear } from './lib/stats.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, a = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
const num = (n) => Number(n || 0).toLocaleString('ru-RU');
export const plural = (n, a, b, c) => { const t = n % 10, h = n % 100; return t === 1 && h !== 11 ? a : t >= 2 && t <= 4 && (h < 12 || h > 14) ? b : c; };
const dm = (ts) => new Date(ts).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
const label = (b, step) => (step === 1 ? dm(b.from) : `${dm(b.from)} – ${dm(b.to - 1)}`);

function niceMax(v) { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 4, 5, 6, 8, 10]) if (m * p >= v && (m * p) % 2 === 0) return m * p; return 10 * p; }

// столбики: series = [{ key, cls, name }] снизу вверх; подсказка по наведению и с клавиатуры
function columns(box, buckets, step, series, tipRows, H = 180) {
  box.textContent = ''; const W = Math.max(280, box.clientWidth || 600), L = 36, R = 4, T = 10, B = 22, ih = H - T - B, iw = W - L - R;
  const max = niceMax(Math.max(...buckets.map((b) => series.reduce((s, x) => s + (b[x.key] || 0), 0))));
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'st-svg', 'aria-hidden': 'true' });
  for (const f of [0, 0.5, 1]) { const y = T + ih * (1 - f); svg.append(sv('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'st-grid' })); const t = sv('text', { x: L - 8, y: y + 4, class: 'st-ax', 'text-anchor': 'end' }); t.textContent = num(max * f); svg.append(t); }
  const bw = iw / buckets.length, w = Math.min(24, Math.max(2, bw - 2)); const every = Math.max(1, Math.ceil(buckets.length / Math.floor(iw / 62)));
  const tip = el('div', 'st-tip'); tip.hidden = true;
  buckets.forEach((b, i) => {
    const x = L + bw * i + (bw - w) / 2; let y = T + ih; const act = series.filter((s) => b[s.key] > 0);
    act.forEach((s, k) => {
      const h = Math.max(2, b[s.key] / max * ih), top = k === act.length - 1, gap = k ? 2 : 0, r = top ? Math.min(4, w / 2, h) : 0; y -= h;
      const hh = Math.max(1, h - gap), yb = y + hh;
      svg.append(sv('path', { class: s.cls, d: `M${x},${yb}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${yb}Z` }));
    });
    if ((buckets.length - 1 - i) % every === 0) { const t = sv('text', { x: Math.min(W - R - 14, x + w / 2), y: H - 5, class: 'st-ax', 'text-anchor': 'middle' }); t.textContent = dm(b.from); svg.append(t); }
    const hit = sv('rect', { x: L + bw * i, y: T, width: bw, height: ih, class: 'st-hit' });
    hit.addEventListener('pointerenter', () => {
      tip.textContent = ''; tip.append(el('b', '', label(b, step))); for (const [n, v, c] of tipRows(b)) { const r = el('div'); if (c) r.append(el('i', c)); r.append(document.createTextNode(`${n}: `), el('strong', '', v)); tip.append(r); }
      tip.hidden = false; const c = L + bw * (i + 0.5), tw = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(W - tw, c - tw / 2)) + 'px';
    });
    svg.append(hit);
  });
  svg.addEventListener('pointerleave', () => { tip.hidden = true; });
  box.append(svg, tip);
}

function table(head, rows, empty) {
  const t = el('table'); const tr = el('tr'); for (const h of head) tr.append(el('th', '', h)); const th = el('thead'); th.append(tr); const tb = el('tbody');
  if (!rows.length) { const r = el('tr'), d = el('td', 'hint', empty); d.colSpan = head.length; r.append(d); tb.append(r); }
  for (const row of rows) { const r = el('tr'); for (const c of row) { const d = el('td'); d.append(c instanceof Node ? c : document.createTextNode(String(c))); r.append(d); } tb.append(r); }
  t.append(th, tb); return t;
}

let allPartners = false;
export async function renderStats() {
  const days = Number($('stRange').value) || 30; const [hist, rt, cfg, vs] = await Promise.all([getHistory(), getRuntime(), getConfig(), chrome.storage.local.get('visits')]);
  const our = (cfg.exchange.our || {}).url || ''; const host = our ? hostOf(our).replace(/^www\./, '').toLowerCase() : ''; const vis = (vs.visits || {})[host] || null;
  const s = computeStats(hist, days, Date.now(), vis);
  const tiles = $('stTiles'); tiles.textContent = '';
  for (const [v, t] of [[num(s.ok), plural(s.ok, 'обмен', 'обмена', 'обменов')], [s.rate === null ? '—' : s.rate + '%', 'удачных'], [num(s.forums), plural(s.forums, 'форум', 'форума', 'форумов')], [s.secs === null ? '—' : num(s.secs), 'секунд на обмен']]) { const d = el('div', 'tile'); d.append(el('b', '', v), el('span', '', t)); tiles.append(d); }
  const per = s.step === 1 ? 'по дням' : 'по неделям'; $('stChartH').textContent = 'Обмены ' + per;
  const has = s.ok + s.bad > 0; $('stEmpty').hidden = has; $('stBody').hidden = !has;
  if (has) {
    columns($('stChart'), s.buckets, s.step, [{ key: 'ok', cls: 'st-ok' }, { key: 'bad', cls: 'st-bad' }], (b) => [['удачных', num(b.ok), 'st-kok'], ['неудач', num(b.bad), 'st-kbad']]);
    const T = $('stTable'); T.textContent = ''; T.append(table(['Когда', 'Удачных', 'Неудач', 'Участников за сутки'], s.buckets.filter((b) => b.ok || b.bad || b.guests !== null).reverse().map((b) => [label(b, s.step), num(b.ok), num(b.bad), b.guests === null ? '—' : num(b.guests)]), 'Пока пусто'));
    const P = $('stPartners'); P.textContent = ''; const list = allPartners ? s.partners : s.partners.slice(0, 10);
    P.append(table(['Форум', 'Обменов', 'Неудач', 'Последний'], list.map((p) => { let n = document.createTextNode(p.name); if (p.url && /^https?:/.test(p.url)) { n = el('a', '', p.name); n.href = p.url; n.target = '_blank'; n.rel = 'noreferrer'; n.title = 'Наша последняя реклама там'; } return [n, num(p.ok), num(p.bad), p.last ? dm(p.last) : '—']; }), 'Пока пусто'));
    const more = $('stMore'); more.hidden = s.partners.length <= 10; more.textContent = allPartners ? 'Показать первые 10' : `Показать все (${s.partners.length})`;
    const F = $('stFlyers'); F.textContent = ''; const fl = s.flyers.slice(0, 20); const top = Math.max(1, ...fl.map((f) => f.n));
    if (!fl.length) F.append(el('p', 'hint', 'Счёт начнётся с первого обмена после обновления до 1.31.'));
    for (const f of fl) {
      const r = el('div', 'st-fl'); const pic = el('div', 'st-pic');
      if (/^https?:\/\//.test(f.ad)) { const im = el('img'); im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.alt = ''; im.src = f.ad; im.onerror = () => im.remove(); pic.append(im); }
      const mid = el('div', 'st-flm'); mid.append(el('span', '', /^https?:\/\//.test(f.ad) ? f.ad.split('/').pop() : f.ad)); const bar = el('div', 'st-bar'), i = el('i'); i.style.width = f.n / top * 100 + '%'; bar.append(i); mid.append(bar);
      r.append(pic, mid, el('b', '', num(f.n))); F.append(r);
    }
  }
  // посещаемость
  const g = $('stGuests'), known = s.buckets.filter((b) => b.guests !== null); g.textContent = '';
  if (known.length >= 2) columns(g, s.buckets, s.step, [{ key: 'guests', cls: 'st-g' }], (b) => [['участников за сутки', b.guests === null ? 'нет данных' : num(b.guests)], ['обменов', num(b.ok)]], 130);
  $('stGuestsHint').textContent = !our ? 'Укажите адрес своего форума во вкладке «Взаимный PR».' : vis && vis.shown === false && !known.length ? 'Ваш форум не показывает на главной «посетили за сутки», поэтому посчитать не получится.'
    : known.length < 2 ? 'Данные собираются: бот несколько раз в день смотрит «посетили за сутки» на главной вашего форума. График появится через пару дней.' + (known.length ? ` Сегодня: ${num(known[0].guests)} участников.` : '')
      : 'Сколько зарегистрированных участников зашли за сутки, по счётчику на главной. Гостей без регистрации он не считает. Рост рядом с обменами ещё не доказывает, что дело в рекламе, но связь видно.';
  const n = rt.numbers || {}; $('stNumbers').hidden = !(n.total > 0);
  if (n.total > 0) { $('stTotal').textContent = num(n.total); $('stTotalT').textContent = `${plural(n.total, 'обмен', 'обмена', 'обменов')} сделали все вороны вместе` + (n.week ? `, из них ${num(n.week)} за последнюю неделю` : ''); }
  await renderYear(hist, cfg);
}

// ---------- Итоги года
const W = 1080, H = 1350; let cur = null;
const img = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
const nice = (k) => new Date(k + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const partOfDay = (h) => (h < 5 ? 'ночью' : h < 11 ? 'утром' : h < 17 ? 'днём' : h < 23 ? 'вечером' : 'ночью');
export async function drawYear(cv, y, forum) {
  cv.width = W; cv.height = H; const c = cv.getContext('2d');
  try { await Promise.all(['200 200px Jost', '400 40px Jost', '500 40px Jost'].map((f) => document.fonts.load(f, 'Итоги 2026'))); await document.fonts.load('italic 400 40px "Noto Serif"', 'Ворон'); } catch {}
  const bg = c.createLinearGradient(0, 0, W * 0.5, H); bg.addColorStop(0, '#1a1d2b'); bg.addColorStop(0.55, '#2b3150'); bg.addColorStop(1, '#422c47'); c.fillStyle = bg; c.fillRect(0, 0, W, H);
  let sd = y.year; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(230,238,242,${0.08 + rnd() * 0.35})`; c.beginPath(); c.arc(rnd() * W, rnd() * H, 1 + rnd() * 3.2, 0, 7); c.fill(); }
  const rv = await img('icons/raven_ny.svg'); if (rv) c.drawImage(rv, W - 420, 50, 350, 350);
  const text = (t, x, yy, font, col, maxW, min = 22) => { let sz = Number(font.match(/(\d+)px/)[1]); const f = (z) => font.replace(/\d+px/, z + 'px'); c.font = f(sz); while (maxW && c.measureText(t).width > maxW && sz > min) c.font = f(--sz); if (maxW && c.measureText(t).width > maxW) { while (t.length > 2 && c.measureText(t + '…').width > maxW) t = t.slice(0, -1); t = t.trimEnd() + '…'; } c.fillStyle = col; c.fillText(t, x, yy); return c.measureText(t).width; };
  const X = 80, light = '#e6eef2', mut = '#a9b9c6', gold = '#e8c15a'; c.textBaseline = 'alphabetic';
  text(`Итоги ${y.year} года`, X, 170, '500 64px Jost', light, 540); text('с Вороном', X, 232, 'italic 400 44px "Noto Serif"', gold);
  if (forum) text(forum, X, 312, '400 40px Jost', mut, 540);
  text(num(y.total), X - 6, 610, '200 260px Jost', light, W - 160); text(`${plural(y.total, 'обмен', 'обмена', 'обменов')} рекламой с ${y.forums} ${plural(y.forums, 'форумом', 'форумами', 'форумами')}`, X, 690, '400 46px Jost', light, W - 160);
  const cell = (x, yy, h, v, s) => { c.fillStyle = 'rgba(136,186,200,.55)'; c.fillRect(x, yy - 38, 44, 3); text(h, x, yy + 10, '400 32px Jost', mut, 440); text(v, x, yy + 72, '500 50px Jost', light, 440, 30); text(s, x, yy + 116, '400 32px Jost', mut, 440); };
  const x2 = 570; cell(X, 830, 'Самый верный партнёр', y.friend, `${num(y.friendN)} ${plural(y.friendN, 'обмен', 'обмена', 'обменов')}`);
  cell(x2, 830, 'Самый удачный день', nice(y.bestDay), `${num(y.bestDayN)} ${plural(y.bestDayN, 'обмен', 'обмена', 'обменов')}`);
  cell(X, 1050, 'Без перерыва', `${y.streak} ${plural(y.streak, 'день', 'дня', 'дней')}`, 'самая длинная серия');
  cell(x2, 1050, 'Любимое время', partOfDay(y.hour), `чаще всего в ${y.hour}:00`);
  text('Сделано Вороном — взаимный PR для форумов', X, 1282, 'italic 400 30px "Noto Serif"', mut, W - 160);
}
async function renderYear(hist, cfg) {
  const y = yearSummary(hist, summaryYear()); cur = y; $('stYear').hidden = !y.total; if (!y.total) return;
  $('stYearH').textContent = `Итоги ${y.year} года`; const first = new Date(y.since); const late = first.getMonth() > 0 || first.getDate() > 10;
  $('stYearHint').textContent = 'Картинку можно сохранить и выложить у себя на форуме.' + (late ? ` Считается по журналу в этом браузере, он начинается с ${first.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}.` : '');
  await drawYear($('stCanvas'), y, (cfg.exchange.our || {}).name || '');
}
export function initStats() {
  $('stRange').onchange = renderStats; $('stMore').onclick = () => { allPartners = !allPartners; renderStats(); };
  $('stSave').onclick = () => $('stCanvas').toBlob((b) => { const a = el('a'); a.href = URL.createObjectURL(b); a.download = `Итоги ${cur.year} с Вороном.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
  $('stCopy').onclick = async () => { const y = cur; const t = `Итоги ${y.year} года с Вороном: ${num(y.total)} ${plural(y.total, 'обмен', 'обмена', 'обменов')} рекламой, форумов: ${y.forums}. Самый верный партнёр — «${y.friend}» (${num(y.friendN)}). Самый удачный день — ${nice(y.bestDay)} (${num(y.bestDayN)}). Самая длинная серия — ${y.streak} ${plural(y.streak, 'день', 'дня', 'дней')} подряд.`; await navigator.clipboard.writeText(t); $('stCopy').textContent = 'Скопировано'; setTimeout(() => { $('stCopy').textContent = 'Скопировать текстом'; }, 1500); };
  const on = () => $('s-stats').classList.contains('on'); let tm; window.addEventListener('resize', () => { clearTimeout(tm); tm = setTimeout(() => { if (on()) renderStats(); }, 200); });
  chrome.storage.onChanged.addListener((ch) => { if ((ch.history || ch.visits) && on()) renderStats(); });
}
