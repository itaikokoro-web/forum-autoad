import { CATALOG as BASE, CATALOG_META } from './lib/catalog.js';
import { applyCatalogPatch, effectivePatch } from './lib/cloud.js';
import { unfitLocked } from './lib/schedule.js';
// рабочая копия каталога: базовый список + правки из админ-кабинета
const CATALOG = BASE.slice();
import { guessEngine } from './lib/engines.js';
import { getRuntime, patchRuntime } from './lib/store.js';

const $ = (id) => document.getElementById(id);
const OPEN = new Set(['активный', 'камерный', 'тест', 'поиск амс', 'не указано']);
const SIZE_ORDER = ['до 10', '10–29', '30–69', '70–149', '150+', 'нет данных'];
const AGE_ORDER = ['2024+', '2021–2023', '2016–2020', 'до 2016', 'не указан'];
const GROUP_TITLES = { страна: 'Страна / регион', поколение: 'Поколение', сеттинг: 'Сеттинг', фандом: 'Фандом / вселенная' };
const PAGE = 36;
const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
const hue = (str) => [...String(str)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };

function prLabels(i) {
  const a = []; const p = i.pr;
  if (p.tb) a.push('тема + баннер'); if (p.mtb) a.push('только баннер'); if (p.vip) a.push('VIP-условия');
  if (p.none) a.push('без партнёрства'); if (!a.length) a.push('не указано');
  return a;
}
const FIELDS = [
  ['graphics', 'Графика', (i) => [i.graphics], null, true],
  ['org', 'Тип игры', (i) => [i.org], null, false],
  ['size', 'Посещаемость за сутки', (i) => [i.size], SIZE_ORDER, true],
  ['ageBin', 'Возраст форума', (i) => [i.ageBin], AGE_ORDER, false],
  ['pr', 'Партнёрство', (i) => prLabels(i), null, true],
  ['engine', 'Движок', (i) => [i.engine === 'rusff' ? 'rusff / mybb.ru и родственные' : 'свой домен'], null, false],
];
const SORTS = {
  visits: ['По посещаемости', (a, b) => (b.visits ?? -1) - (a.visits ?? -1)],
  name: ['По алфавиту', (a, b) => a.name.localeCompare(b.name, 'ru')],
  newest: ['Сначала новые', (a, b) => (b.year ?? 0) - (a.year ?? 0)],
  oldest: ['Сначала старые', (a, b) => (a.year ?? 9999) - (b.year ?? 9999)],
};
const hayOf = (i) => norm([i.name, hostOf(i.url), i.genre, i.graphics, i.org, i.comment, i.alt, (i.pr || {}).raw, ...(i.tags || []).map((t) => t.t)].join(' '));
const HAY = new Map(CATALOG.map((i) => [i.id, hayOf(i)]));

const state = { q: '', genre: null, f: {}, tags: new Set(), tagQ: '', live: true, tb: false, profiles: '', sort: 'visits', shown: PAGE, sel: new Set() };

function match(i, skip) {
  if (state.live && !OPEN.has(i.status)) return false;
  if (state.q) { const h = HAY.get(i.id); for (const w of norm(state.q).split(/\s+/).filter(Boolean)) if (!h.includes(w)) return false; }
  if (skip !== 'genre' && state.genre && i.genre !== state.genre) return false;
  for (const [k, , fn] of FIELDS) { if (k === skip) continue; const s = state.f[k]; if (s && s.size && !fn(i).some((v) => s.has(v))) return false; }
  if (state.tags.size && !i.tags.some((t) => state.tags.has(t.t))) return false;
  if (state.tb && !(i.pr.tb || i.pr.mtb)) return false;
  const n = Number(state.profiles); if (n > 0 && i.pr.min && i.pr.min > n) return false;
  return true;
}
const count = (items, fn) => { const m = new Map(); for (const i of items) for (const v of fn(i)) m.set(v, (m.get(v) || 0) + 1); return m; };

export function initCatalog(getCfg, save, renderPartners, uid) {
  const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
  const have = () => new Set(getCfg().exchange.partners.map((p) => hostOf(p.url)));
  // у форума бывает несколько адресов (свой домен + rusff): учитываем все
  const hostsOf = (i) => [i.url, ...String(i.alt || '').split(/[\s,]+/)].map((u) => { try { return hostOf(u); } catch { return ''; } }).filter(Boolean);
  // форумы, которые бот убрал из партнёров как неподходящие (нет PR-аккаунта, тема закрыта, форум закрыт…)
  let unfit = {};
  const loadUnfit = async () => { unfit = (await getRuntime()).unfit || {}; };
  const applyPatch = async () => {   // правки каталога из админ-кабинета
    const patch = effectivePatch(await getRuntime());
    const next = applyCatalogPatch(BASE, patch);
    CATALOG.length = 0; CATALOG.push(...next); HAY.clear(); for (const i of CATALOG) HAY.set(i.id, hayOf(i));
    $('catMeta').textContent = `Каталог: ${CATALOG.length} форумов · обновлён ${CATALOG_META.updated} (по каталогу Маяка)`;
  };
  Promise.all([loadUnfit(), applyPatch()]).then(() => draw());
  chrome.storage.onChanged.addListener((ch) => { if (ch.runtime && (JSON.stringify(((ch.runtime.newValue || {}).cloud || {}).settings) !== JSON.stringify(((ch.runtime.oldValue || {}).cloud || {}).settings) || ((ch.runtime.newValue || {}).cloudTopics || {}).ts !== ((ch.runtime.oldValue || {}).cloudTopics || {}).ts)) applyPatch().then(() => draw()); if (ch.runtime) { const nv = (ch.runtime.newValue || {}).unfit || {}; if (JSON.stringify(nv) !== JSON.stringify(unfit)) { unfit = nv; drawResults(); } } });

  // ---------- вкладки жанров
  function drawGenres() {
    const box = $('catGenres'); box.innerHTML = '';
    const items = CATALOG.filter((i) => match(i, 'genre')); const m = count(items, (i) => [i.genre]);
    const mk = (name, n) => { const b = el('button', 'gtab' + ((state.genre || null) === name ? ' on' : ''));
      b.append(el('span', '', name || 'Все жанры'), el('em', '', String(n))); b.onclick = () => { state.genre = name; state.shown = PAGE; draw(); }; box.appendChild(b); };
    mk(null, items.length);
    [...m.keys()].sort((a, b) => m.get(b) - m.get(a)).forEach((g) => mk(g, m.get(g)));
  }
  // ---------- фильтры слева
  function check(parent, label, n, on, fn) {
    const l = el('label', 'ck' + (on ? ' on' : '')); const c = el('input'); c.type = 'checkbox'; c.checked = on; c.onchange = fn;
    l.append(c, el('span', '', label), el('em', '', String(n))); parent.appendChild(l);
  }
  function drawFilters() {
    const box = $('catFilters'); const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.k));
    const firstDraw = !box.children.length; box.innerHTML = '';
    const tg = el('div', 'tgl');
    const sw = (txt, key, hint) => { const l = el('label', 'sw'); const c = el('input'); c.type = 'checkbox'; c.checked = state[key]; c.onchange = () => { state[key] = c.checked; state.shown = PAGE; draw(); }; l.append(c, el('i'), el('span', '', txt)); if (hint) l.title = hint; tg.appendChild(l); };
    sw('Только действующие', 'live', 'Скрыть закрытые форумы'); sw('Обмен возможен', 'tb', 'Тема + баннер или только баннер');
    box.appendChild(tg);
    const pr = el('div', 'prof'); pr.append(el('span', '', 'У нас анкет:')); const pi = el('input'); pi.type = 'number'; pi.min = 0; pi.placeholder = '—'; pi.value = state.profiles;
    pi.oninput = () => { state.profiles = pi.value; state.shown = PAGE; drawResults(); drawActive(); drawGenres(); }; pr.appendChild(pi); pr.title = 'Скроет форумы, где партнёрство «актив от N» выше вашего числа анкет'; box.appendChild(pr);
    for (const [k, title, fn, order, defOpen] of FIELDS) {
      const det = el('details', 'fsec'); det.dataset.k = k; det.open = firstDraw ? defOpen : open.has(k) || (state.f[k] && state.f[k].size > 0);
      det.appendChild(el('summary', '', title));
      const m = count(CATALOG.filter((i) => match(i, k)), fn); const set = state.f[k] || (state.f[k] = new Set());
      [...m.keys()].sort((a, b) => (order ? order.indexOf(a) - order.indexOf(b) : m.get(b) - m.get(a))).forEach((n) =>
        check(det, n, m.get(n), set.has(n), () => { set.has(n) ? set.delete(n) : set.add(n); state.shown = PAGE; draw(); }));
      box.appendChild(det);
    }
    const det = el('details', 'fsec'); det.dataset.k = 'tags'; det.open = firstDraw ? false : open.has('tags') || state.tags.size > 0 || !!state.tagQ;
    det.appendChild(el('summary', '', 'Тематика подробнее'));
    const ti = el('input', 'tagq'); ti.placeholder = 'Найти фандом, страну…'; ti.value = state.tagQ;
    ti.oninput = () => { state.tagQ = ti.value; drawTagList(); }; det.appendChild(ti);
    const holder = el('div', 'taglist'); det.appendChild(holder); box.appendChild(det);
    function drawTagList() {
      holder.innerHTML = ''; const q = norm(state.tagQ);
      const items = CATALOG.filter((i) => match(i));
      for (const g of Object.keys(GROUP_TITLES)) {
        const m = new Map(); for (const i of items) for (const t of i.tags) if (t.g === g && (!q || norm(t.t).includes(q))) m.set(t.t, (m.get(t.t) || 0) + 1);
        if (!m.size) continue; holder.appendChild(el('div', 'gsub', GROUP_TITLES[g]));
        [...m.keys()].sort((a, b) => m.get(b) - m.get(a)).slice(0, q ? 60 : 14).forEach((n) =>
          check(holder, n, m.get(n), state.tags.has(n), () => { state.tags.has(n) ? state.tags.delete(n) : state.tags.add(n); state.shown = PAGE; draw(); }));
      }
      if (!holder.children.length) holder.appendChild(el('div', 'hint', 'Ничего не найдено'));
    }
    drawTagList();
  }
  // ---------- плашка активных фильтров
  function drawActive() {
    const box = $('catActive'); box.innerHTML = '';
    const list = CATALOG.filter((i) => match(i));
    box.appendChild(el('b', 'found', `Найдено: ${list.length}`));
    const chip = (txt, fn) => { const c = el('button', 'achip'); c.append(el('span', '', txt), el('i', '', '×')); c.onclick = fn; box.appendChild(c); };
    if (state.q) chip(`«${state.q}»`, () => { state.q = ''; $('catQ').value = ''; state.shown = PAGE; draw(); });
    if (state.genre) chip(state.genre, () => { state.genre = null; draw(); });
    for (const [k] of FIELDS) for (const v of state.f[k] || []) chip(v, () => { state.f[k].delete(v); state.shown = PAGE; draw(); });
    for (const t of state.tags) chip(t, () => { state.tags.delete(t); state.shown = PAGE; draw(); });
    if (state.tb) chip('обмен возможен', () => { state.tb = false; draw(); });
    if (Number(state.profiles) > 0) chip(`анкет: ${state.profiles}`, () => { state.profiles = ''; draw(); });
    const dirty = state.q || state.genre || state.tags.size || state.tb || Number(state.profiles) > 0 || Object.values(state.f).some((s) => s.size);
    if (dirty) { const r = el('button', 'link', 'Сбросить всё'); r.onclick = reset; box.appendChild(r); }
    const all = el('button', 'link right', 'Выбрать все найденные'); all.onclick = () => { const h = have(); list.forEach((i) => { if (OPEN.has(i.status) && !h.has(hostOf(i.url))) state.sel.add(i.id); }); drawResults(); drawSel(); }; box.appendChild(all);
  }
  const hl = (parent, text) => {
    const q = norm(state.q).split(/\s+/).filter(Boolean); const n = norm(text);
    if (!q.length) { parent.textContent = text; return; }
    const marks = []; for (const w of q) { let p = n.indexOf(w); while (p >= 0) { marks.push([p, p + w.length]); p = n.indexOf(w, p + w.length); } }
    marks.sort((a, b) => a[0] - b[0]); let pos = 0;
    for (const [s, e] of marks) { if (s < pos) continue; parent.append(text.slice(pos, s)); parent.appendChild(el('mark', '', text.slice(s, e))); pos = e; }
    parent.append(text.slice(pos));
  };
  // ---------- карточки
  function card(i, haveSet) {
    const host = hostOf(i.url); const hs = hostsOf(i); const added = hs.some((h) => haveSet.has(h)); const closed = !OPEN.has(i.status); const uf = hs.map((h) => unfit[h]).find(Boolean); const np = !!i.noPr || unfitLocked(uf);
    const c = el('div', 'fcard' + (closed ? ' closed' : '') + (uf ? ' unfit' : '') + (np ? ' nopr' : '') + (state.sel.has(i.id) ? ' sel' : ''));
    const head = el('div', 'fhead'); const av = el('div', 'av'); const h = hue(i.genre);
    av.style.background = `linear-gradient(135deg,hsl(${h} 78% 60%),hsl(${(h + 45) % 360} 80% 52%))`; av.textContent = (i.name.trim()[0] || '?').toUpperCase(); head.appendChild(av);
    const t = el('div', 'ftitle2'); const a = el('a'); a.href = i.url; a.target = '_blank'; a.rel = 'noreferrer'; hl(a, i.name); t.appendChild(a);
    const sub = el('span', 'host', host); t.appendChild(sub); head.appendChild(t);
    if (!closed) { const cb = el('input'); cb.type = 'checkbox'; cb.className = 'pick'; cb.disabled = added || !!uf || np; cb.checked = state.sel.has(i.id); cb.title = 'Выбрать для добавления';
      cb.onchange = () => { cb.checked ? state.sel.add(i.id) : state.sel.delete(i.id); c.classList.toggle('sel', cb.checked); drawSel(); }; head.appendChild(cb); }
    c.appendChild(head);
    const tags = el('div', 'ftags'); const gt = el('span', 'gtag', i.genre); gt.style.background = `hsl(${hue(i.genre)} 80% 92%)`; gt.style.color = `hsl(${hue(i.genre)} 60% 30%)`; tags.appendChild(gt);
    i.tags.slice(0, 3).forEach((x) => tags.appendChild(el('span', 'stag', x.t))); if (i.tags.length > 3) tags.appendChild(el('span', 'stag more', `+${i.tags.length - 3}`));
    if (closed) tags.appendChild(el('span', 'stag bad', i.status));
    c.appendChild(tags);
    const st = el('div', 'fstats');
    const stat = (ic, txt, title) => { const s = el('span'); s.appendChild(el('i', '', ic)); s.appendChild(document.createTextNode(String(txt))); if (title) s.title = title; st.appendChild(s); };
    stat('в сутки', i.visits != null ? i.visits : '—', 'Посетителей за сутки'); stat('открыт', i.year || '—', 'Год открытия');
    if (i.graphics !== 'не указано') stat('графика', i.graphics); if (i.org !== 'не указано') stat('тип', i.org);
    c.appendChild(st);
    const bd = el('div', 'fbadges'); const p = i.pr;
    if (p.tb) bd.appendChild(el('span', 'bd ok', 'тема + баннер')); if (p.mtb) bd.appendChild(el('span', 'bd blue', 'только баннер'));
    if (p.vip) bd.appendChild(el('span', 'bd vip', 'VIP')); if (p.min) bd.appendChild(el('span', 'bd warn', `актив от ${p.min}`)); if (p.cond) bd.appendChild(el('span', 'bd warn', 'с условиями'));
    if (i.mayak) bd.appendChild(el('span', 'bd blue', 'есть на Маяке'));
    if (p.none) bd.appendChild(el('span', 'bd gray', 'без партнёрства')); if (!(p.tb || p.mtb || p.vip || p.min || p.cond || p.none)) bd.appendChild(el('span', 'bd gray', 'партнёрство не указано'));
    c.appendChild(bd);
    if (np) bd.prepend(el('span', 'bd gray', 'не для пиара'));
    if (i.comment) c.appendChild(el('div', 'fnote', i.comment));
    if (i.noPr) { const nb = el('div', 'unfitb', 'Не для пиара: ' + (i.noPrReason || 'рекламы на форуме нет')); nb.appendChild(el('small', '', 'Форум есть в каталоге для знакомства, но бот на нём не рекламирует.')); c.appendChild(nb); }
    else if (uf) { const ub = el('div', 'unfitb', 'Не подходит: ' + uf.label); ub.appendChild(el('small', '', 'проверено ботом ' + new Date(uf.ts).toLocaleDateString('ru-RU') + (uf.reason ? ' · ' + uf.reason.slice(0, 120) : ''))); c.appendChild(ub); }
    const act = el('div', 'fact');
    const add = el('button', added || uf || np ? '' : 'pri', np ? 'Не для пиара' : added ? '✓ В партнёрах' : uf ? 'Всё равно добавить' : '+ В партнёры'); add.disabled = added || closed || np;
    add.onclick = async () => { if (np) return; if (uf) { const u = { ...unfit }; delete u[host]; unfit = u; await patchRuntime({ unfit: u }); } addPartners([i.id]); }; act.appendChild(add);
    const open = el('a', 'btn', 'Открыть ↗'); open.href = i.url; open.target = '_blank'; open.rel = 'noreferrer'; act.appendChild(open);
    c.appendChild(act); return c;
  }
  function drawResults() {
    const body = $('catBody'); body.innerHTML = '';
    const list = CATALOG.filter((i) => match(i)).sort((a, b) => SORTS[state.sort][1](a, b) || a.name.localeCompare(b.name, 'ru'));
    const h = have(); list.slice(0, state.shown).forEach((i) => body.appendChild(card(i, h)));
    if (!list.length) body.appendChild(el('div', 'empty wide', 'Ничего не нашлось. Попробуйте убрать часть фильтров или изменить запрос.'));
    const more = $('catMore'); more.style.display = list.length > state.shown ? '' : 'none'; more.textContent = `Показать ещё (${Math.min(PAGE, list.length - state.shown)} из ${list.length - state.shown})`;
  }
  function drawSel() {
    const n = state.sel.size; $('selBar').classList.toggle('show', n > 0); $('selN').textContent = `Выбрано: ${n}`;
  }
  function addPartners(ids) {
    const cfg = getCfg();
    const h = have(); let n = 0;
    for (const id of ids) { const i = CATALOG.find((x) => x.id === id); if (!i) continue; const host = hostOf(i.url); const hs = hostsOf(i); if (i.noPr || hs.some((x) => unfitLocked(unfit[x])) || hs.some((x) => h.has(x)) || (ids.length > 1 && hs.some((x) => unfit[x]))) continue;
      cfg.exchange.partners.push({ id: uid(), name: i.name, url: new URL(i.url).pathname.length > 1 ? i.url.replace(/\/+$/, '') : new URL(i.url).origin, engine: guessEngine(host), nick: '', password: '', adThread: '', codeIndex: 1, repeatDays: 0, catalogId: i.id });
      h.add(host); n++; state.sel.delete(id); }
    save(); renderPartners(); draw(); toast(n ? `Добавлено партнёров: ${n}. Они появились на вкладке «Партнёры».` : 'Эти форумы уже в списке партнёров.');
  }
  let tt; function toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('show'), 3800); }
  function reset() { state.q = ''; state.genre = null; state.f = {}; state.tags.clear(); state.tagQ = ''; state.tb = false; state.profiles = ''; state.shown = PAGE; $('catQ').value = ''; draw(); }
  function draw() { drawGenres(); drawFilters(); drawActive(); drawResults(); drawSel(); $('catQClear').style.display = state.q ? '' : 'none'; }

  let dt; $('catQ').addEventListener('input', () => { clearTimeout(dt); dt = setTimeout(() => { state.q = $('catQ').value.trim(); state.shown = PAGE; draw(); }, 140); });
  $('catQClear').onclick = () => { $('catQ').value = ''; state.q = ''; draw(); $('catQ').focus(); };
  const so = $('catSort'); so.innerHTML = ''; for (const [k, [t]] of Object.entries(SORTS)) { const o = el('option', '', t); o.value = k; so.appendChild(o); }
  so.onchange = () => { state.sort = so.value; state.shown = PAGE; drawResults(); };
  $('catMore').onclick = () => { state.shown += PAGE; drawResults(); };
  $('catNone').onclick = () => { state.sel.clear(); drawResults(); drawSel(); };
  $('catAdd').onclick = () => addPartners([...state.sel]);
  if (!$('catMeta').textContent) $('catMeta').textContent = `Каталог: ${CATALOG.length} форумов · обновлён ${CATALOG_META.updated} (по каталогу Маяка)`;
  return { draw };
}
