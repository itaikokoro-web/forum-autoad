import { getConfig, setConfig, getHistory, getRuntime, patchRuntime, getAdRot, hostOf, DEFAULT_TEMPLATE, DEFAULT_REPLY } from './lib/store.js';
import { render, countVariants } from './lib/spintax.js';
import { guessEngine } from './lib/engines.js';
import { initCatalog } from './catalog_ui.js';
import { explain } from './explain.js';
import { accountInfo, signIn, signUp, signOut, authFetch } from './lib/account.js';
import { CLOUD, noPrHosts, effectivePatch, emailState } from './lib/cloud.js';
import { unfitLocked, limitSummary } from './lib/schedule.js';
import { CATALOG } from './lib/catalog.js';
import { startOmen } from './wishes.js';
import { applyFestive } from './festive.js';
import { initStats, renderStats } from './stats_ui.js';

const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);
let cfg;
let curTpl = null;
let editId = null;
let catalog = null;

const uid = () => Math.random().toString(36).slice(2, 10);
let lastSaved = '';
const save = () => { lastSaved = JSON.stringify(cfg); return setConfig(cfg); };
let tmr;
const saveSoon = () => { clearTimeout(tmr); tmr = setTimeout(save, 350); };

// ---------- вкладки
document.querySelectorAll('#nav button').forEach((b) => (b.onclick = () => {
  if (b.dataset.t === 'ex' && cfg) renderOur();
  if (b.dataset.t === 'cat' && catalog) catalog.draw();
  document.querySelectorAll('#nav button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('section').forEach((s) => s.classList.toggle('on', s.id === 's-' + b.dataset.t));
  if (b.dataset.t === 'more') { helperState(); $('autoUpdate').checked = cfg.settings.autoUpdate !== false; }
  if (b.dataset.t === 'log') { renderLog(); renderFails(); renderDone(); renderRun(); }
  if (b.dataset.t === 'news') renderNews(true);
  if (b.dataset.t === 'stats') renderStats();
}));
initStats();
// вкладки внутри «Настроек»
function showSetGroup(g) {
  document.querySelectorAll('#setTabs [data-st]').forEach((x) => x.classList.toggle('on', x.dataset.st === g));
  document.querySelectorAll('#s-more [data-sg]').forEach((c) => c.classList.toggle('show', c.dataset.sg === g));
  try { localStorage.setItem('ad_settab', g); } catch {}
}
document.querySelectorAll('#setTabs [data-st]').forEach((b) => (b.onclick = () => showSetGroup(b.dataset.st)));
showSetGroup((() => { try { return localStorage.getItem('ad_settab') || 'acc'; } catch { return 'acc'; } })());

// ---------- взаимопиар
let editPid = null;
const OUR = { oName: 'name', oUrl: 'url', oNick: 'nick', oPass: 'password', oThread: 'adThread', oTpl: 'adTemplate', oReply: 'replyTemplate', oBtn: 'prButton' };
function renderOur() {
  const o = cfg.exchange.our;
  const sel = $('oTpl'); sel.innerHTML = '';
  for (const n of Object.keys(cfg.templates)) { const op = document.createElement('option'); op.value = op.textContent = n; sel.appendChild(op); }
  for (const [id, k] of Object.entries(OUR)) $(id).value = o[k] ?? '';
  if (!cfg.templates[o.adTemplate]) $('oTpl').value = Object.keys(cfg.templates)[0];
}
for (const [id, k] of Object.entries(OUR)) {
  $(id).addEventListener(id === 'oReply' ? 'input' : 'change', () => {
    let v = $(id).value.trim();
    if (id === 'oReply') v = $(id).value;
    if (id === 'oUrl') v = v.replace(/\/+$/, '');
    cfg.exchange.our[k] = v; saveSoon();
  });
}
const hue = (str) => { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const avatar = (name) => { const e = document.createElement('div'); e.className = 'av'; const h = hue(name);
  e.style.background = `linear-gradient(135deg,hsl(${h} 78% 60%),hsl(${(h + 45) % 360} 80% 52%))`; e.textContent = (String(name).trim()[0] || '?').toUpperCase(); return e; };
$('exDelAll').onclick = async () => {
  const n = cfg.exchange.partners.length;
  if (!n) { alert('Список партнёров уже пуст.'); return; }
  if (!confirm(`Удалить всех партнёров (${n})? Их логины и пароли тоже сотрутся. История отправок и отметки «не подходит» в каталоге сохранятся.`)) return;
  if (!confirm('Точно удалить? Потом можно добавить нужных заново из «Каталога форумов».')) return;
  cfg.exchange.partners = [];
  await save();
  await patchRuntime({ partnerFlags: {}, exchangeState: {}, discovered: {}, adCache: {} });   // отметки «не подходит» в каталоге сохраняем: иначе при новом добавлении вернутся заведомо негодные форумы
  renderPartners(); if (catalog) catalog.draw();
};

let pf = 'all';   // фильтр на «Партнёрах»: all | bad | ok | new
async function renderPartners() {
  const body = $('partBody'); body.innerHTML = '';
  const ps = cfg.exchange.partners;
  $('noPart').style.display = ps.length ? 'none' : 'block';
  const hist = await getHistory(); const rt = await getRuntime();
  const last = {}; let total = 0, today = 0, failed = 0; const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  for (const h of hist) { if (h.kind === 'exchange') { last[h.jobId] = h; if (h.status === 'ok') { total++; if (h.ts >= d0.getTime()) today++; } } }
  $('tPartners').textContent = ps.length; $('tTotal').textContent = total; $('tToday').textContent = today;
  const now = Date.now(); const flags = rt.partnerFlags || {};
  const flagOf = (p) => { const f = flags[p.id]; return f && f.until > now ? f : null; };
  const byFlag = {}; for (const p of ps) { const f = flagOf(p); if (f) byFlag[f.label] = (byFlag[f.label] || 0) + 1; }
  const nSkip = Object.values(byFlag).reduce((a, b) => a + b, 0);
  const sk = $('partSkip'); sk.innerHTML = '';
  const unfit = rt.unfit || {}; const nUnfit = Object.keys(unfit).length;
  if (nUnfit) {
    const ln = document.createElement('div');
    ln.append(`Убрано из партнёров как неподходящие: ${nUnfit} (` + Object.entries(Object.values(unfit).reduce((m, u) => { m[u.label] = (m[u.label] || 0) + 1; return m; }, {})).map(([k, v]) => `${k} — ${v}`).join(', ') + '). Они отмечены в каталоге.');
    // вернуть можно только тех, у кого причина уже могла пройти (тема была закрыта, заморозка) и прошло 30 дней
    const back = Object.entries(unfit).filter(([, u]) => !unfitLocked(u));
    if (back.length) {
      const rb2 = document.createElement('button'); rb2.textContent = `Вернуть в партнёры (${back.length})`;
      rb2.title = 'Только форумы, где причина могла пройти. Форумы без PR-входа или без рекламной темы вернуть нельзя.';
      rb2.onclick = async () => {
        if (!confirm(`Вернуть в партнёры ${back.length} форумов, убранных ботом больше 30 дней назад?`)) return;
        const have = new Set(cfg.exchange.partners.map((x) => hostOf(x.url)));
        const u2 = { ...unfit };
        for (const [h, u] of back) { if (u.partner && !have.has(h)) cfg.exchange.partners.push(u.partner); delete u2[h]; }
        await save(); await patchRuntime({ unfit: u2 }); renderPartners(); if (catalog) catalog.draw();
      };
      ln.appendChild(rb2);
    }
    sk.appendChild(ln);
  }
  // форумы «не для пиара» (пометка в каталоге или из админ-кабинета): бот их пропускает
  const np = noPrHosts(CATALOG, effectivePatch(rt));
  const npList = ps.filter((p) => { try { return np.has(new URL(p.url).host.replace(/^www\./, '').toLowerCase()); } catch { return false; } });
  if (npList.length) {
    const ln = document.createElement('div');
    ln.append(`Не для пиара: ${npList.length} (${npList.map((p) => p.name).slice(0, 5).join(', ')}${npList.length > 5 ? '…' : ''}) — рекламы на этих форумах нет, бот их не трогает. `);
    const rb3 = document.createElement('button'); rb3.textContent = 'Убрать их из партнёров';
    rb3.onclick = async () => { if (!confirm(`Убрать из партнёров ${npList.length} форумов «не для пиара»? В каталоге они останутся.`)) return; const ids = new Set(npList.map((p) => p.id)); cfg.exchange.partners = cfg.exchange.partners.filter((p) => !ids.has(p.id)); await save(); renderPartners(); if (catalog) catalog.draw(); };
    ln.appendChild(rb3); sk.appendChild(ln);
  }
  if (nSkip) {
    sk.append('В работе ', Object.assign(document.createElement('b'), { textContent: String(ps.length - nSkip) }), ' · пропускаются ', Object.assign(document.createElement('b'), { textContent: String(nSkip) }),
      ': ' + Object.entries(byFlag).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} — ${v}`).join(', ') + '.');
    const rb = document.createElement('button'); rb.textContent = 'Вернуть всех в работу';
    rb.onclick = async () => { if (confirm('Снять все пометки «пропускается»? Бот снова попробует эти форумы.')) { await send({ type: 'unflag', all: true }); renderPartners(); } };
    sk.appendChild(rb);
  }
  // в какую группу попадает партнёр: с ошибкой (последняя попытка неудачная или пометка «пропускается»), без ошибки, ещё не пробовали
  const kindOf = (p) => { const lh = last[p.id]; if (flagOf(p) || (lh && !['ok', 'dry_run', 'skipped_last_own'].includes(lh.status))) return 'bad'; return lh ? 'ok' : 'new'; };
  const cnt = { all: ps.length, bad: 0, ok: 0, new: 0 }; for (const p of ps) cnt[kindOf(p)]++;
  const tabs = $('pfTabs'); tabs.innerHTML = '';
  for (const [k, label] of [['all', 'Все'], ['bad', 'С ошибкой'], ['ok', 'Без ошибки'], ['new', 'Ещё не пробовали']]) {
    const b = document.createElement('button'); b.className = 'gtab' + (pf === k ? ' on' : '');
    b.append(label); const em = document.createElement('em'); em.textContent = String(cnt[k]); b.appendChild(em);
    b.onclick = () => { pf = k; renderPartners(); }; tabs.appendChild(b);
  }
  $('partFilter').style.display = ps.length ? '' : 'none';
  const q = ($('pfQ').value || '').trim().toLowerCase();
  const order = ps.map((p, i) => [p, i]).sort((a, b) => (!!flagOf(a[0]) - !!flagOf(b[0])) || a[1] - b[1]).map((x) => x[0])
    .filter((p) => (pf === 'all' || kindOf(p) === pf) && (!q || (p.name + ' ' + p.url).toLowerCase().includes(q)));
  $('pfEmpty').style.display = ps.length && !order.length ? 'block' : 'none';
  order.forEach((p, i) => {
    const card = document.createElement('div'); card.className = 'pcard'; card.style.animationDelay = (i * 40) + 'ms';
    const head = document.createElement('div'); head.className = 'phead';
    head.appendChild(avatar(p.name));
    const t = document.createElement('div'); t.className = 'ptitle';
    const nm = document.createElement('b'); nm.textContent = p.name; const u = document.createElement('a'); u.href = p.url; u.target = '_blank'; u.rel = 'noreferrer'; u.textContent = p.url.replace(/^https?:\/\//, '');
    t.append(nm, u); head.appendChild(t);
    const lh = last[p.id]; const bad = !!lh && !['ok', 'dry_run', 'skipped_last_own'].includes(lh.status); if (bad) failed++;
    if (lh && !flagOf(p)) { const [txt, cls] = ST[lh.status] || [lh.status, '']; const tag = document.createElement('span'); tag.className = 'tag ' + cls; tag.textContent = txt; tag.title = new Date(lh.ts).toLocaleString('ru-RU'); head.appendChild(tag); }
    const fg = flagOf(p);
    if (fg) card.classList.add('skipped');
    if (bad && !fg) card.classList.add('failed'); else if (lh && lh.status === 'ok') card.classList.add('okc');
    card.appendChild(head);
    if (fg) {
      const sb = document.createElement('div'); sb.className = 'skipb';
      const tx = document.createElement('div'); const bb = document.createElement('b'); bb.textContent = 'Пропускается: ' + fg.label;
      const sp2 = document.createElement('span'); sp2.textContent = ' до ' + new Date(fg.until).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '. Бот не будет брать этот форум в прогоны.';
      tx.append(bb, sp2);
      const ub = document.createElement('button'); ub.textContent = 'Вернуть в работу';
      ub.onclick = async () => { await send({ type: 'unflag', id: p.id }); renderPartners(); };
      sb.append(tx, ub); card.appendChild(sb);
    }
    const meta = document.createElement('div'); meta.className = 'pmeta';
    const chip = (k, v, title) => { const c = document.createElement('div'); c.className = 'mchip'; const i = document.createElement('i'); i.textContent = k; const sp = document.createElement('span'); sp.textContent = v; c.append(i, sp); if (title) c.title = title; meta.appendChild(c); };
    chip('аккаунт', p.nick || 'PR-аккаунт форума'); chip('вход', p.password ? 'по паролю' : 'кнопка PR');
    chip('тема', p.adThread ? 'указана' : 'автопоиск', p.adThread || '');
    card.appendChild(meta);
    if (bad) {
      const x = explain(lh); const until = (rt.blockedUntil || {})[hostOf(p.url)];
      const bn = document.createElement('div'); bn.className = 'fail';
      const hd = document.createElement('div'); hd.className = 'fail-h';
      const ttl = document.createElement('b'); ttl.textContent = x.title; const wh = document.createElement('span'); wh.className = 'fail-w'; wh.textContent = x.where + (x.stage ? ' · шаг: ' + x.stage : '');
      hd.append(ttl, wh); bn.appendChild(hd);
      const r = document.createElement('div'); r.className = 'fail-r'; r.textContent = x.reason; bn.appendChild(r);
      if (x.hint) { const hi = document.createElement('div'); hi.className = 'fail-t'; hi.textContent = x.hint; bn.appendChild(hi); }
      const ft = document.createElement('div'); ft.className = 'fail-f';
      ft.textContent = new Date(lh.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + (until && until > Date.now() ? ' · форум на паузе до ' + new Date(until).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
      if (lh.error && lh.error !== x.reason) { const d = document.createElement('details'); const sm = document.createElement('summary'); sm.textContent = 'Технический текст'; const pre = document.createElement('div'); pre.className = 'fail-raw'; pre.textContent = lh.error; d.append(sm, pre); bn.appendChild(d); }
      bn.appendChild(ft); card.appendChild(bn);
    }
    const act = document.createElement('div'); act.className = 'pact';
    const mk = (t, fn, cls) => { const b = document.createElement('button'); b.textContent = t; if (cls) b.className = cls; b.onclick = fn; act.appendChild(b); };
    mk('Проба', () => { send({ type: 'runJob', kind: 'exchange', jobId: p.id, dry: true }); goLog(); });
    mk('Обмен', () => { if (confirm(`Сделать обмен с «${p.name}» прямо сейчас (будут отправлены 2 сообщения)?`)) { send({ type: 'runJob', kind: 'exchange', jobId: p.id, dry: false }); goLog(); } else send({ type: 'pressCancel', action: 'one', kind: 'exchange', jobId: p.id }); }, 'pri');
    mk('Изменить', () => openPartner(p));
    mk('Удалить', () => { if (confirm('Удалить партнёра из списка?')) { cfg.exchange.partners = cfg.exchange.partners.filter((x) => x.id !== p.id); save(); renderPartners(); } }, 'danger');
    card.appendChild(act); body.appendChild(card);
  });
  failed = ps.filter((p) => { const lh = last[p.id]; return lh && !['ok', 'dry_run', 'skipped_last_own'].includes(lh.status); }).length;
  $('tFailed').textContent = failed; $('tFailedTile').classList.toggle('bad', failed > 0);
}
let blockedCache = { np: new Set(), unfit: {} };
async function refreshBlocked() { const rt = await getRuntime(); blockedCache = { np: noPrHosts(CATALOG, effectivePatch(rt)), unfit: rt.unfit || {} }; }
function blockedHost(h) {
  if (blockedCache.np.has(h)) { const i = CATALOG.find((x) => [x.url, ...String(x.alt || '').split(/\s+/)].filter(Boolean).some((v) => { try { return new URL(v).host.replace(/^www\./, '').toLowerCase() === h; } catch { return false; } })); return 'форум помечен в каталоге «не для пиара»' + (i && i.noPrReason ? ` (${i.noPrReason})` : ''); }
  const uf = blockedCache.unfit[h]; if (unfitLocked(uf)) return `бот проверил его и убрал: ${uf.label}`;
  return '';
}
function openPartner(p) {
  refreshBlocked();
  editPid = p?.id || null;
  $('pTitle').textContent = p ? 'Изменить партнёра' : 'Добавить партнёра';
  $('pUrl').value = p?.url || ''; $('pName').value = p?.name || '';
  $('pNick').value = p?.nick || ''; $('pPass').value = p?.password || '';   // данные «Наш форум» сюда не подставляем: они только для нашего форума
  $('pThread').value = p?.adThread || ''; $('pBtn').value = p?.prButton || ''; $('pCode').value = p?.codeIndex || 1;
  $('pdlg').showModal();
}
$('pUrl').addEventListener('input', () => {
  const v = $('pUrl').value.trim();
  let u; try { u = new URL(v); } catch { return; }
  if (editPid === null) $('pName').value = $('pName').value || u.host;
});
$('pCancel').onclick = () => $('pdlg').close();
$('partForm').addEventListener('submit', (e) => {
  let url = $('pUrl').value.trim();
  let u; try { u = new URL(url); } catch { alert('Адрес форума должен начинаться с http:// или https://'); e.preventDefault(); return; }
  url = u.origin;
  const prev = editPid ? cfg.exchange.partners.find((x) => x.id === editPid) : null;
  if (!prev) {   // новый партнёр: форумы, где рекламы нет (пометка в каталоге или вывод бота), добавить нельзя
    const h = u.host.replace(/^www\./, '').toLowerCase();
    const why = blockedHost(h);
    if (why) { alert(`«${u.host}» нельзя добавить в партнёры: ${why}.`); e.preventDefault(); return; }
  }
  const part = { ...(prev || {}), id: editPid || uid(), name: $('pName').value.trim() || u.host, url, engine: (prev && hostOf(prev.url) === u.host && prev.engine) || guessEngine(u.host), nick: $('pNick').value.trim(),
    password: $('pPass').value, adThread: $('pThread').value.trim(), prButton: $('pBtn').value.trim(), codeIndex: Math.max(1, Number($('pCode').value) || 1) };
  if (editPid) cfg.exchange.partners = cfg.exchange.partners.map((x) => (x.id === editPid ? part : x)); else cfg.exchange.partners.push(part);
  if (editPid) send({ type: 'unflag', id: editPid });
  save(); renderPartners();
});
$('addPartner').onclick = () => openPartner(null);
$('exDry').onclick = () => { send({ type: 'runNow', dry: true, scope: 'exchange' }); goLog(); };
try { $('exCount').value = localStorage.getItem('ad_excount') || 10; } catch {}
$('exNow').onclick = () => {
  const n = Math.max(1, Math.min(500, Number($('exCount').value) || 10));
  try { localStorage.setItem('ad_excount', String(n)); } catch {}
  if (confirm(`Сделать до ${n} обменов? Форумы, где сегодня уже была наша реклама, пропускаются. Дневной лимит на этот прогон не действует. Будут отправлены сообщения на ваш форум и на форумы партнёров.`)) { send({ type: 'runNow', dry: false, scope: 'exchange', count: n }); goLog(); }
  else send({ type: 'pressCancel', action: 'run', want: n });
};
$('exStop').onclick = () => send({ type: 'stop' });
$('clearBlocks2').onclick = async () => { await send({ type: 'clearBlocks' }); renderPaused(); renderPartners(); };

function goLog() { document.querySelector('[data-t=log]').click(); }

// ---------- текст
const varsToText = (v) => Object.entries(v).map(([k, x]) => `${k} = ${x}`).join('\n');
const textToVars = (t) => Object.fromEntries(t.split('\n').filter((l) => l.includes('=') && !l.trim().startsWith('#')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }).filter(([k]) => k));
function renderTpls(select) {
  const list = $('tplList');
  list.innerHTML = '';
  const names = Object.keys(cfg.templates);
  curTpl = select && cfg.templates[select] !== undefined ? select : (names.includes(curTpl) ? curTpl : names[0]);
  for (const n of names) {
    const b = document.createElement('button'); b.textContent = n; b.className = n === curTpl ? 'on' : '';
    b.onclick = () => { curTpl = n; renderTpls(); }; list.appendChild(b);
  }
  $('tplText').value = cfg.templates[curTpl];
  $('variants').textContent = `Вариантов в шаблоне: ${countVariants(cfg.templates[curTpl]).toLocaleString('ru-RU')}`;
  if (cfg.exchange) { renderOur(); renderAdCode(); renderAdsExtra(); }
}
$('tplText').addEventListener('input', () => { cfg.templates[curTpl] = $('tplText').value; $('variants').textContent = `Вариантов в шаблоне: ${countVariants($('tplText').value).toLocaleString('ru-RU')}`; saveSoon(); });
$('vars').addEventListener('input', () => { cfg.variables = textToVars($('vars').value); saveSoon(); });
$('newTpl').onclick = () => {
  const n = (prompt('Название нового шаблона (латиницей, без пробелов):') || '').trim().replace(/\s+/g, '_');
  if (!n) return;
  if (cfg.templates[n] !== undefined) { alert('Такой шаблон уже есть'); return; }
  cfg.templates[n] = 'Ваш текст рекламы здесь'; save(); renderTpls(n);
};
$('delTpl').onclick = () => {
  if (Object.keys(cfg.templates).length <= 1) { alert('Должен остаться хотя бы один шаблон.'); return; }
  if (cfg.jobs.some((j) => j.template === curTpl)) { alert(`Шаблон «${curTpl}» выбран в некоторых темах. Сначала смените его там.`); return; }
  if (confirm(`Удалить шаблон «${curTpl}»?`)) { delete cfg.templates[curTpl]; save(); renderTpls(); }
};
$('prevBtn').onclick = () => {
  try { $('prev').textContent = render(cfg.templates[curTpl], { forum_name: 'Название форума', ...cfg.variables }); }
  catch (e) { $('prev').textContent = 'Ошибка: ' + e.message; }
};

// простое поле: код рекламы как есть
function renderAdCode() {
  const o = cfg.exchange.our; const t = cfg.templates[o.adTemplate] ?? '';
  const isDefault = t === DEFAULT_TEMPLATE;
  $('adCode').value = isDefault && !o.adPlain ? '' : t;
  const fancy = !o.adPlain && /\{[^{}]*\|[^{}]*\}|\{\{/.test(t) && !isDefault;
  $('adInfo').textContent = fancy ? 'В вашем шаблоне есть вариации или переменные. Если измените текст здесь, он будет отправляться ровно как написан, без вариаций.' : (t && !isDefault ? 'Текст отправляется ровно как написан.' : '');
}
$('adCode').addEventListener('input', () => {
  const o = cfg.exchange.our;
  if (!cfg.templates[o.adTemplate] && cfg.templates[o.adTemplate] !== '') o.adTemplate = Object.keys(cfg.templates)[0];
  cfg.templates[o.adTemplate] = $('adCode').value; o.adPlain = true;
  $('adInfo').textContent = 'Текст отправляется ровно как написан.'; saveSoon();
  if (curTpl === o.adTemplate) { $('tplText').value = $('adCode').value; }
});

// дополнительные листовки (our.adsExtra): бот разносит их по очереди вместе с первой
function renderAdsExtra() {
  const o = cfg.exchange.our; const box = $('adsExtra'); box.innerHTML = '';
  (o.adsExtra || []).forEach((t, i) => {
    const row = document.createElement('div'); row.className = 'ad-extra';
    const head = document.createElement('div'); head.className = 'ad-extra-h';
    const lb = document.createElement('label'); lb.textContent = `Листовка ${i + 2}`;
    const del = document.createElement('button'); del.className = 'danger'; del.textContent = 'Удалить';
    del.onclick = () => { if ((o.adsExtra[i] || '').trim() && !confirm(`Удалить листовку ${i + 2}?`)) return; o.adsExtra.splice(i, 1); save(); renderAdsExtra(); };
    head.append(lb, del);
    const ta = document.createElement('textarea'); ta.rows = 7; ta.spellcheck = false; ta.value = t;
    ta.placeholder = 'Ещё один вариант рекламы в BBCode: другой баннер, текст, оформление…';
    ta.addEventListener('input', () => { o.adsExtra[i] = ta.value; saveSoon(); adRotInfo(); });
    row.append(head, ta); box.appendChild(row);
  });
  adRotInfo();
}
async function adRotInfo() {
  const o = cfg.exchange.our; const n = 1 + (o.adsExtra || []).filter((a) => String(a || '').trim()).length;
  if (n < 2) { $('adRotInfo').textContent = ''; return; }
  const nx = ((await getAdRot()) % n) + 1;
  const txt = [cfg.templates[o.adTemplate], ...(o.adsExtra || [])].map((a) => String(a || '').trim()).filter(Boolean);
  const same = txt.length !== new Set(txt).size;
  $('adRotInfo').textContent = `Листовок: ${n}. Следующий обмен получит листовку ${nx}.` + (same ? ' Внимание: среди листовок есть одинаковые.' : '');
}
$('adAdd').onclick = () => {
  const o = cfg.exchange.our; o.adsExtra = [...(o.adsExtra || []), ''];
  save(); renderAdsExtra();
  const tas = $('adsExtra').querySelectorAll('textarea'); tas[tas.length - 1]?.focus();
};

// ---------- разведка (включается в кабинете для отдельных установок)
async function renderScout() {
  const rt = await getRuntime(); const l = (((rt.cloud || {}).settings || {}).scout_installs);
  const on = Array.isArray(l) && rt.cloudId && l.includes(rt.cloudId);
  $('scoutCard').style.display = on ? '' : 'none'; if (!on) return;
  const sc = rt.scout || {};
  $('scoutInfo').textContent = sc.running ? 'идёт разведка… итоги появятся в журнале' : sc.last ? `последняя: ${new Date(sc.last).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · проверено ${sc.checked || 0}, живых ${sc.live || 0}${sc.error ? ' · ошибка: ' + sc.error : ''}` : (sc.error ? 'ошибка: ' + sc.error : 'ещё не запускалась');
  $('scoutGo').disabled = !!sc.running;
}
$('scoutGo').onclick = () => { send({ type: 'scoutNow' }); $('scoutGo').disabled = true; $('scoutInfo').textContent = 'идёт разведка… итоги появятся в журнале'; };
chrome.storage.onChanged.addListener((ch) => { if (ch.runtime && JSON.stringify((ch.runtime.newValue || {}).scout) !== JSON.stringify((ch.runtime.oldValue || {}).scout)) renderScout(); });
renderScout();

// ---------- лимиты обменов (задаёт админ в кабинете) и «Обнулить лимиты»
async function renderLimits() {
  const [c, h] = await Promise.all([getConfig(), getHistory()]);
  const L = limitSummary(c, h, Date.now());
  const parts = [];
  parts.push(L.perDay ? `обменов сегодня: <b>${L.today} из ${L.perDay}</b>` : `обменов сегодня: <b>${L.todayAll}</b> (без дневного лимита)`);
  parts.push(L.repeatDays ? `повтор у партнёра: <b>через ${L.repeatDays} ${L.repeatDays === 1 ? 'день' : L.repeatDays < 5 ? 'дня' : 'дней'}</b> ${L.rolling ? '(полными сутками)' : '(по календарным дням, с полуночи)'}` : 'повтор у партнёра: <b>на следующий день</b>');
  parts.push(L.perForum ? `на одном форуме: <b>${L.perForum === 1 ? 'раз' : L.perForum + ' раза'} в день</b>` : 'на одном форуме: <b>без ограничения</b>');
  if (L.resetAt) parts.push(`обнулено ${new Date(L.resetAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
  $('limText').innerHTML = parts.join(' · ');
  $('limReset').hidden = !L.allowReset;
}
$('limReset').onclick = async () => {
  if (!confirm('Обнулить лимиты?\n\nДневной счётчик обменов, «повтор у партнёра» и паузы после ошибок начнутся заново. Правило «не больше одной рекламы на форуме в день» останется.')) return;
  const r = await send({ type: 'resetLimits' });
  if (r && r.ok === false) alert(r.error); renderLimits();
};
chrome.storage.onChanged.addListener((ch) => { if (ch.history || ch.config || (ch.runtime && (JSON.stringify(((ch.runtime.newValue || {}).cloud || {}).limits) !== JSON.stringify(((ch.runtime.oldValue || {}).cloud || {}).limits) || (ch.runtime.newValue || {}).limitResetAt !== (ch.runtime.oldValue || {}).limitResetAt))) renderLimits(); });
renderLimits();

// ---------- обновления
function showUpd(u) {
  $('updCur').textContent = chrome.runtime.getManifest().version;
  const out = $('updOut'); while (out.childNodes.length > 2) out.removeChild(out.lastChild);
  const add = (t) => out.appendChild(document.createTextNode(t));
  $('updInstall').style.display = 'none';
  if (!u) { add(' · ещё не проверяли'); return; }
  if (!u.ok) { add(' · ' + (u.error || 'ошибка проверки')); return; }
  if (u.installing) add(" · ставлю обновление, расширение сейчас перезапустится…");
  else if (u.has) { add(' · есть новая версия' + (u.error ? ` (${u.error})` : '')); $('updInstall').style.display = ''; }
  else add(' · у вас последняя версия');
}
async function helperState() {
  const box = $('updHelper'); box.textContent = 'Проверяю помощник обновлений…';
  const r = await send({ type: 'helperPing' });
  box.innerHTML = '';
  if (r && r.ok) { box.textContent = 'Помощник обновлений установлен.'; return; }
  box.append('Помощник обновлений не установлен, поэтому расширение может только сообщить о новой версии. Установить его нужно один раз: откройте папку расширения → папка helper → дважды щёлкните install.bat. ID этого расширения: ');
  const c = document.createElement('code'); c.textContent = chrome.runtime.id; c.style.userSelect = 'all'; box.appendChild(c);
}
$('updCheck').onclick = async () => { $('updCheck').disabled = true; showUpd(await send({ type: 'checkUpdate', install: false })); $('updCheck').disabled = false; helperState(); };
$('updInstall').onclick = async () => { $('updInstall').disabled = true; const u = await send({ type: 'checkUpdate', install: true }); showUpd(u); $('updInstall').disabled = false; if (u && u.noHelper) helperState(); };
$('autoUpdate').onchange = () => { cfg.settings.autoUpdate = $('autoUpdate').checked; save(); };
getRuntime().then((r) => showUpd(r.update));

// ---------- настройки
const NUM = ['failurePauseHours', 'navTimeoutSec', 'ourPauseMin', 'ourPauseMax'];
const NUM0 = ['prefetch', 'adCacheHours'];
function renderSettings() {
  const s = cfg.settings;
  $('h0').value = s.activeHours[0]; $('h1').value = s.activeHours[1];
  for (const k of NUM) $(k).value = s[k];
  for (const k of NUM0) $(k).value = s[k] ?? 0;
  $('timezone').value = s.timezone; $('captchaMode').value = s.captchaMode;
  $('notify').checked = s.notify; $('verifyNick').checked = s.verifyNick !== false; $('lightMode').checked = s.lightMode !== false; $('fastSend').checked = s.fastSend !== false; $('autoRemoveBad').checked = s.autoRemoveBad !== false;
  $('prLoginText').value = s.prLoginText || '';
  renderPaused();
}
async function renderPaused() {
  const rt = await getRuntime(); const box = $('pausedBox'); box.textContent = '';
  const now = Date.now(); const names = {};
  for (const p of (cfg.exchange?.partners || [])) names[hostOf(p.url)] = p.name;
  const rows = Object.entries(rt.blockedUntil || {}).filter(([, t]) => t > now);
  if (!rows.length) { box.innerHTML = '<span class="hint">Сейчас ни один форум не стоит на паузе.</span>'; return; }
  const t = document.createElement('div'); t.className = 'hint'; t.textContent = 'На паузе:'; box.appendChild(t);
  for (const [h, until] of rows) { const d = document.createElement('div'); d.className = 'pmeta'; d.textContent = (names[h] || h) + ' — до ' + new Date(until).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); box.appendChild(d); }
}
function readSettings() {
  const s = cfg.settings;
  s.activeHours = [Number($('h0').value), Number($('h1').value)];
  for (const k of NUM) s[k] = Math.max(1, Number($(k).value) || s[k]);
  for (const k of NUM0) { const v = Number($(k).value); s[k] = Number.isFinite(v) && v >= 0 ? v : s[k]; }
  if (s.ourPauseMin > s.ourPauseMax) [s.ourPauseMin, s.ourPauseMax] = [s.ourPauseMax, s.ourPauseMin];
  const tz = $('timezone').value.trim();
  try { new Intl.DateTimeFormat('ru', { timeZone: tz }); s.timezone = tz; } catch { alert('Часовой пояс пишется как Europe/Moscow, Europe/Chisinau и т.п.'); $('timezone').value = s.timezone; }
  s.captchaMode = $('captchaMode').value; s.notify = $('notify').checked; s.verifyNick = $('verifyNick').checked; s.autoRemoveBad = $('autoRemoveBad').checked; s.lightMode = $('lightMode').checked; s.fastSend = $('fastSend').checked;
  { const v = $('prLoginText').value.trim(); try { new RegExp(v); s.prLoginText = v; } catch { alert('Название кнопки PR-входа: некорректное выражение'); } }
  save();
}
['h0', 'h1', ...NUM, ...NUM0, 'timezone', 'captchaMode', 'notify', 'verifyNick', 'lightMode', 'fastSend', 'autoRemoveBad', 'prLoginText'].forEach((id) => $(id).addEventListener('change', readSettings));
$('export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' }));
  a.download = 'autoad-settings.json'; a.click();
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  try {
    const c = JSON.parse(await $('file').files[0].text());
    if (!c.jobs || !c.templates || !c.settings) throw new Error('не похоже на файл настроек');
    cfg = c; await save(); init();
  } catch (e) { alert('Не получилось загрузить: ' + e.message); }
};

// ---------- журнал и отчёт
async function renderLog() {
  const { log } = await chrome.storage.local.get('log');
  const box = $('lg'); box.innerHTML = '';
  for (const l of log || []) {
    const d = document.createElement('div');
    d.className = l.level === 'ok' ? 'ok' : l.level === 'bad' ? 'bad' : l.level === 'warn' ? 'warn' : '';
    d.textContent = new Date(l.ts).toLocaleTimeString('ru-RU') + '  ' + l.text;
    box.appendChild(d);
  }
  box.scrollTop = box.scrollHeight;
}

$('pfQ').oninput = () => renderPartners();
$('tFailedTile').style.cursor = 'pointer'; $('tFailedTile').title = 'Показать партнёров с ошибкой';
$('tFailedTile').onclick = () => { pf = 'bad'; renderPartners(); $('partFilter').scrollIntoView({ behavior: 'smooth', block: 'start' }); };

// ---------- вкладка «Размещено»: где реклама прошла по-настоящему
let doneText = '';
async function renderDone() {
  const all = (await getHistory()).filter((h) => h.kind === 'exchange' && h.status === 'ok');
  const range = $('doneRange').value, now = Date.now();
  let from = 0;
  if (range === 'today') { const d = new Date(); d.setHours(0, 0, 0, 0); from = d.getTime(); }
  else if (range === '7') from = now - 7 * 864e5;
  else if (range === 'run') { const r = (await getRuntime()).run || {}; from = r.startedAt && !r.dry ? r.startedAt : now; }
  const list = all.filter((h) => h.ts >= from).reverse();
  $('doneCnt').textContent = list.length ? String(list.length) : '';
  const body = $('doneList'); body.innerHTML = ''; const lines = [];
  if (!list.length) { body.innerHTML = '<tr><td colspan="5" class="hint">' + (range === 'run' ? 'В последнем настоящем прогоне размещений нет.' : 'За этот период размещений нет. Пробные прогоны сюда не попадают.') + '</td></tr>'; doneText = ''; return; }
  const a = (href, text) => { const x = document.createElement('a'); x.href = href; x.target = '_blank'; x.rel = 'noreferrer'; x.textContent = text; return x; };
  for (const h of list) {
    const tr = document.createElement('tr');
    const t = new Date(h.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const td = (...kids) => { const c = document.createElement('td'); c.append(...kids); tr.appendChild(c); return c; };
    td(t);
    td(h.forum || h.host || '');
    const title = h.threadTitle || (h.thread ? 'тема' : '—');
    td(h.thread ? a(h.thread, title) : title);
    td(h.adOf > 1 ? `${h.adNo} из ${h.adOf}` : '—');
    const links = td(); links.style.whiteSpace = 'nowrap';
    if (h.postUrl) links.append(a(h.postUrl, 'наша реклама у них'));
    if (h.ourPostUrl) { if (h.postUrl) links.append(document.createElement('br')); links.append(a(h.ourPostUrl, 'их реклама у нас')); }
    body.appendChild(tr);
    lines.push(`${t} | ${h.forum || h.host} | ${title} | тема: ${h.thread || '-'}${h.adOf > 1 ? ` | листовка ${h.adNo} из ${h.adOf}` : ''} | наша реклама: ${h.postUrl || '-'}${h.ourPostUrl ? ' | их реклама у нас: ' + h.ourPostUrl : ''}`);
  }
  doneText = lines.join('\n');
}
$('doneRange').onchange = renderDone;
$('doneCopy').onclick = async () => { try { await navigator.clipboard.writeText(doneText); $('doneCopy').textContent = 'Скопировано'; setTimeout(() => ($('doneCopy').textContent = 'Скопировать список'), 1500); } catch { alert(doneText); } };

// ---------- вкладка «Неудачи»
const BADST = new Set(['captcha', 'flood', 'login_failed', 'closed', 'error']);
let failText = '';
async function renderFails() {
  let hist = (await getHistory()).filter((h) => BADST.has(h.status)).reverse();
  const total = hist.length;
  if ($('failLast').checked) { const seen = new Set(); hist = hist.filter((h) => { const k = h.host || h.forum; if (seen.has(k)) return false; seen.add(k); return true; }); }
  $('failCnt').textContent = total ? String(total) : '';
  const box = $('failList'); box.innerHTML = ''; const lines = [];
  if (!hist.length) { box.innerHTML = '<p class="hint">Неудачных публикаций нет.</p>'; failText = ''; return; }
  for (const h of hist) {
    const x = explain(h);
    const el = document.createElement('div'); el.className = 'fitem';
    const fh = document.createElement('div'); fh.className = 'fh';
    const fn = document.createElement('span'); fn.className = 'fn'; fn.textContent = h.forum || h.host || '';
    const ft = document.createElement('span'); ft.className = 'ft'; ft.textContent = new Date(h.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    fh.append(fn, ft); el.appendChild(fh);
    const fr = document.createElement('div'); fr.className = 'fr';
    const fb = document.createElement('span'); fb.className = 'fb'; fb.textContent = x.title;
    fr.append(fb, document.createTextNode(x.reason + (x.stage ? ' (шаг: ' + x.stage + ', ' + x.where + ')' : ''))); el.appendChild(fr);
    if (x.hint) { const k = document.createElement('div'); k.className = 'fk'; k.textContent = x.hint; el.appendChild(k); }
    const m = document.createElement('div'); m.className = 'fm'; m.textContent = [h.thread, h.error].filter(Boolean).join(' · '); el.appendChild(m);
    box.appendChild(el);
    lines.push(`${fn.textContent} | ${ft.textContent} | ${x.title} | ${x.reason} | шаг: ${x.stage || '-'} | тема: ${h.thread || '-'} | текст: ${h.error || '-'}`);
  }
  failText = lines.join('\n');
}
$('failLast').onchange = renderFails;
$('failReset').onclick = async () => {
  const h = await getHistory(); const n = h.filter((e) => BADST.has(e.status)).length;
  if (!n) { alert('Неудач в списке нет.'); return; }
  if (!confirm(`Удалить ${n} записей о неудачах? Успешные публикации останутся. Красные плашки и пометки «пропускается» у партнёров исчезнут, паузы после ошибок снимутся: бот снова попробует эти форумы.`)) return;
  await send({ type: 'unflag', all: true });
  await chrome.storage.local.set({ history: h.filter((e) => !BADST.has(e.status)) });
  await renderFails(); renderPartners();
};
$('failCopy').onclick = async () => { try { await navigator.clipboard.writeText(failText); $('failCopy').textContent = 'Скопировано'; setTimeout(() => ($('failCopy').textContent = 'Скопировать список'), 1500); } catch { alert(failText); } };
document.querySelectorAll('[data-lt]').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('[data-lt]').forEach((x) => x.classList.toggle('on', x === b));
  $('lt-run').style.display = b.dataset.lt === 'run' ? '' : 'none'; $('lt-fails').style.display = b.dataset.lt === 'fails' ? '' : 'none'; $('lt-done').style.display = b.dataset.lt === 'done' ? '' : 'none';
  if (b.dataset.lt === 'fails') renderFails();
  if (b.dataset.lt === 'done') renderDone();
}));
$('clrLog').onclick = async () => { await chrome.storage.local.set({ log: [] }); renderLog(); };
const ST = { ok: ['опубликовано', 'ok'], dry_run: ['пробный', ''], captcha: ['капча', 'warn'], flood: ['флуд-пауза', 'warn'], login_failed: ['нет входа', 'bad'],
  closed: ['тема закрыта', 'bad'], error: ['ошибка', 'bad'], skipped_last_own: ['последний пост мой', ''] };
chrome.storage.onChanged.addListener((ch) => {
  if (ch.log && document.getElementById('s-log').classList.contains('on')) renderLog();
  if (ch.history && document.getElementById('s-log').classList.contains('on')) { renderFails(); renderDone(); }
});


// ---------- админ-кабинет: объявления, доступ, ID пользователя
// Баннеры внизу страницы: задаются в админке (settings.banners), приходят вместе с ответом кабинета
// Баннеры из кабинета (settings.banners): логотип в углу время от времени переворачивается и показывает баннер на обороте
const FLIP_EVERY = 12000, FLIP_SHOW = 7000;
let flipList = [], flipIdx = 0, flipTimer = null, flipHold = false;
function renderPromo(c) {
  const ok = (u) => /^https?:\/\//.test(u || '');
  const all = (((c || {}).settings || {}).banners || []).filter((b) => b && b.active !== false && (b.img || b.title) && ok(b.url));
  const key = JSON.stringify(all);
  if (renderPromo.key === key) return;
  renderPromo.key = key;
  flipList = all.slice().sort(() => Math.random() - 0.5); flipIdx = 0;
  clearTimeout(flipTimer); $('flip').classList.remove('on');
  if (flipList.length) flipTimer = setTimeout(flipShow, 4000);   // первый раз — вскоре после открытия
}
function flipFill(b) {
  const back = $('brandBack'); back.innerHTML = ''; back.href = b.url; back.title = b.title || '';
  const lbl = document.createElement('span'); lbl.className = 'bl'; lbl.textContent = 'реклама';
  if (b.img && /^https?:\/\//.test(b.img)) { const i = document.createElement('img'); i.src = b.img; i.alt = b.title || ''; i.referrerPolicy = 'no-referrer'; back.append(i); }
  else { const t = document.createElement('span'); t.className = 'bt'; t.textContent = b.title; back.append(t); }
  back.append(lbl);
}
function flipShow() {
  if (!flipList.length) return;
  if (document.hidden) { flipTimer = setTimeout(flipShow, 5000); return; }
  flipFill(flipList[flipIdx % flipList.length]); flipIdx++;
  $('flip').classList.add('on');
  flipTimer = setTimeout(flipBack, FLIP_SHOW);
}
function flipBack() {
  if (flipHold) { flipTimer = setTimeout(flipBack, 1000); return; }   // пока на баннер навели мышь — не переворачиваем обратно
  $('flip').classList.remove('on');
  flipTimer = setTimeout(flipShow, FLIP_EVERY);
}
$('brandBack').addEventListener('mouseenter', () => { flipHold = true; });
$('brandBack').addEventListener('mouseleave', () => { flipHold = false; });
async function renderCloud() {
  const rt = await getRuntime(); const c = rt.cloud || {};
  const em = await emailState();   // все ожидания до очистки блока: иначе два параллельных вызова добавят баннер дважды
  renderPromo(c);
  if (rt.cloudId) $('accId').textContent = rt.cloudId;
  const info = [];
  if (c.ts) info.push('Связь с кабинетом: ' + new Date(c.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
  if (c.status === 'blocked') info.push('Доступ отключён' + (c.block_reason ? ': ' + c.block_reason : ''));
  if (c.error && (!c.ts || c.errTs > c.ts)) info.push('Кабинет сейчас недоступен — бот работает как обычно.');
  $('accInfo').textContent = info.join(' · ');
  const box = $('cloudBanners'); box.innerHTML = '';
  const seen = new Set(rt.cloudSeen || []);
  const show = (cls, text, id) => {
    const d = document.createElement('div'); d.className = 'cban ' + (cls || 'info');
    const p = document.createElement('p'); p.textContent = text; d.appendChild(p);
    if (id) { const b = document.createElement('button'); b.textContent = 'Понятно'; b.onclick = async () => { const r = await getRuntime(); await patchRuntime({ cloudSeen: [...new Set([...(r.cloudSeen || []), id])].slice(-200) }); d.remove(); }; d.appendChild(b); }
    box.appendChild(d);
  };
  if (em.need) {
    const days = Math.max(1, Math.ceil(em.left / 864e5));
    const t = 'Привяжите почту к Ворону.\nОна нужна для статистики (сколько людей реально пользуются ботом), чтобы связываться с вами из расширения и сохранять установку при переустановке Chrome. Почта не показывается другим пользователям и не передаётся третьим лицам, рассылок и спама не будет.\n'
      + (em.blocked ? 'Пока почта не привязана, обмены не запускаются.' : `Сейчас бот работает, но через ${days} ${days === 1 ? 'день' : days < 5 ? 'дня' : 'дней'} без привязки обмены остановятся.`);
    show(em.blocked ? 'bad' : 'warn', t);
    const b = document.createElement('button'); b.textContent = 'Привязать почту';
    b.onclick = () => { document.querySelector('[data-t=more]')?.click(); showSetGroup('acc'); setTimeout(() => $('authMail').focus(), 50); };
    box.lastChild.appendChild(b);
  }
  if (c.status === 'blocked') show('bad', 'Доступ к боту отключён разработчиком' + (c.block_reason ? ': ' + c.block_reason : '') + '. Ваш ID: ' + (rt.cloudId || '—'));
  else if (c.settings && c.settings.require_plan === true && !(c.plan && c.plan !== 'free' && (!c.paid_until || new Date(c.paid_until) > new Date())))
    show('warn', 'Для работы бота нужна подписка. Сообщите разработчику свой ID: ' + (rt.cloudId || '—'));
  for (const a of (c.announcements || [])) if (!seen.has(a.id) && a.level !== 'info') show(a.level, a.text, a.id);
  renderNews(false);
}
// ---------- вкладка «Что нового?»
let newsTok = 0;
async function renderNews(open) {
  const tok = ++newsTok;
  const rt = await getRuntime(); const c = rt.cloud || {};
  const seen = new Set(rt.cloudSeen || []);
  const list = c.announcements || [];
  const unseen = list.filter((a) => !seen.has(a.id)).length;
  if (tok === newsTok && !open) $('newsBadge').textContent = unseen ? String(unseen) : '';
  if (!open) return;
  const box = $('newsList'); box.innerHTML = '';
  $('newsCnt').textContent = list.length ? `Всего: ${list.length}` : '';
  if (!list.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Пока ничего нет. Здесь появятся обновления, которые публикует разработчик.'; box.appendChild(p); }
  for (const a of list) {
    const d = document.createElement('div'); d.className = 'news-item' + (seen.has(a.id) ? '' : ' new');
    d.style.cssText = 'border-top:1px solid var(--b);padding:16px 0' + (seen.has(a.id) ? '' : ';border-left:2px solid var(--bad);padding-left:14px');
    const h = document.createElement('div'); h.style.cssText = 'font:400 17px var(--sans)';
    h.textContent = (a.title || (a.level === 'info' ? 'Обновление' : 'Важно')) + (seen.has(a.id) ? '' : '  · новое');
    const t = document.createElement('div'); t.style.cssText = 'margin-top:6px;white-space:pre-wrap;font:300 15px/1.5 var(--sans)'; t.textContent = a.text;
    const m = document.createElement('div'); m.className = 'hint'; m.style.marginTop = '8px';
    m.textContent = a.ts ? new Date(a.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    d.append(h, t, m); box.appendChild(d);
  }
  // открыли вкладку: всё показанное считаем прочитанным (подсветка остаётся до перерисовки)
  await patchRuntime({ cloudSeen: [...new Set([...(rt.cloudSeen || []), ...list.map((a) => a.id)])].slice(-300) });
  if (tok === newsTok) $('newsBadge').textContent = '';
}
$('newsAll').onclick = async () => { const r = await getRuntime(); const ids = ((r.cloud || {}).announcements || []).map((a) => a.id); await patchRuntime({ cloudSeen: [...new Set([...(r.cloudSeen || []), ...ids])].slice(-300) }); renderNews(true); };

// ---------- вход и регистрация (почта + пароль)
async function renderAuth() {
  const a = await accountInfo();
  $('authOut').hidden = !!a; $('authSigned').hidden = !a;
  $('fbFab').hidden = !a; if (!a) $('fbPanel').hidden = true;
  if (a) fbLoadList().catch(() => {});
  if (a) $('authWho').textContent = a.email;
  renderCloud().catch(() => {});
}
const authMsg = (id, text, bad) => { const e = $(id); e.textContent = text; e.style.color = bad ? 'var(--bad)' : ''; };
async function authDo(fn, okText) {
  const email = $('authMail').value.trim(); const pass = $('authPass').value;
  if (!email || !pass) return authMsg('authMsg', 'Укажите почту и пароль.', true);
  for (const b of ['authIn', 'authUp']) $(b).disabled = true;
  try {
    const res = await fn(email, pass);
    $('authPass').value = '';
    if (res && res.need_confirm) authMsg('authMsg', 'Аккаунт создан. Откройте письмо от сервиса, подтвердите почту и затем войдите.', false);
    else { authMsg('authMsg', okText, false); await renderAuth(); }
  } catch (e) { authMsg('authMsg', String(e.message || e), true); }
  finally { for (const b of ['authIn', 'authUp']) $(b).disabled = false; }
}
$('authIn').onclick = () => authDo(signIn, 'Вы вошли. Установка привязана к аккаунту.');
$('authUp').onclick = () => authDo(signUp, 'Готово. Аккаунт создан и вход выполнен.');
$('authOutBtn').onclick = async () => { await signOut(); authMsg('authMsg2', 'Вы вышли из аккаунта.', false); await renderAuth(); };

// ---------- связь с разработчиком (чат; только для вошедших)
const fb = { threads: [], cur: null, filter: 'open', file: null, urls: new Map() };
const FB_MAX = 5 * 1024 * 1024;
const fbErr = (t, bad = true) => { const e = $('fbMsg'); e.textContent = t || ''; e.style.color = bad ? 'var(--bad)' : ''; };
const fbRpc = (fn, body) => authFetch('/rest/v1/rpc/' + fn, { json: body });
async function fbSignedUrl(path) {
  const hit = fb.urls.get(path); if (hit && hit.exp > Date.now()) return hit.url;
  const d = await authFetch('/storage/v1/object/sign/feedback/' + path, { json: { expiresIn: 3600 } });
  const url = CLOUD.url.replace(/\/+$/, '') + '/storage/v1' + d.signedURL;
  fb.urls.set(path, { url, exp: Date.now() + 50 * 60e3 });
  return url;
}
async function fbLoadList() {
  fb.threads = await fbRpc('fb_list', {});
  const unread = fb.threads.filter((t) => t.user_unread).length;
  const tabOpen = fbIsOpen();
  $('fbBadge').textContent = (!tabOpen && unread) ? String(unread) : '';
  fbDrawList();
}
function fbDrawList() {
  const list = fb.threads.filter((t) => t.status === fb.filter);
  $('fbList').innerHTML = '';
  if (!list.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = fb.filter === 'open' ? 'Открытых вопросов нет.' : 'Решённых пока нет.'; $('fbList').appendChild(p); }
  for (const t of list) {
    const d = document.createElement('div'); d.className = 'fb-item' + (fb.cur && fb.cur.id === t.id ? ' on' : '');
    const h = document.createElement('div'); h.style.font = '400 16px var(--sans)'; h.textContent = (t.user_unread ? '● ' : '') + t.title;
    const m = document.createElement('small'); m.textContent = new Date(t.updated_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + (t.status === 'resolved' ? ' · решено' : '');
    d.append(h, m); d.onclick = () => fbOpen(t.id); $('fbList').appendChild(d);
  }
}
async function fbOpen(id) {
  fb.cur = await fbRpc('fb_thread', { p_thread: id });
  fbErr('');
  await fbLoadList();
  fbRenderThread();
}
async function fbRenderThread() {
  const box = $('fbMsgs'); box.innerHTML = '';
  const c = fb.cur;
  $('fbHead').textContent = c ? (c.status === 'resolved' ? 'Вопрос решён. Напишите, если проблема вернулась: диалог откроется снова.' : 'Диалог: ' + c.title) : 'Новый вопрос. Опишите, что случилось, и при необходимости приложите скриншот.';
  if (!c) { $('fbCompose').hidden = false; return; }
  for (const m of c.messages) {
    const b = document.createElement('div'); b.className = 'fb-b' + (m.author === 'user' ? ' me' : '');
    const who = document.createElement('small'); who.textContent = (m.author === 'user' ? 'Вы' : 'Разработчик') + ' · ' + new Date(m.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const txt = document.createElement('div'); txt.textContent = m.body || '';
    b.append(who); if (m.body) b.append(txt);
    if (m.image_path) {
      const img = document.createElement('img'); img.alt = 'скриншот'; img.onclick = async () => window.open(await fbSignedUrl(m.image_path), '_blank');
      fbSignedUrl(m.image_path).then((u) => (img.src = u)).catch(() => (img.alt = 'не удалось открыть скриншот'));
      b.append(img);
    }
    box.appendChild(b);
  }
  box.scrollTop = box.scrollHeight;
}
async function fbOpenTab() {
  if (!(await accountInfo())) return;
  $('fbBadge').textContent = '';
  try { await fbLoadList(); if (fb.cur) await fbOpen(fb.cur.id); else fbRenderThread(); } catch (e) { fbErr(String(e.message || e)); }
}
function fbSetFile(f) {
  if (!f) { fb.file = null; $('fbAtt').textContent = ''; return; }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) { fbErr('Можно прикрепить PNG, JPEG или WebP.'); return; }
  if (f.size > FB_MAX) { fbErr('Скриншот больше 5 МБ. Сделайте снимок меньше или сожмите.'); return; }
  fb.file = f; $('fbAtt').textContent = 'Скриншот: ' + (f.name || 'из буфера'); fbErr('', false);
}
$('fbAttach').onclick = () => $('fbFile').click();
$('fbFile').onchange = () => fbSetFile($('fbFile').files[0]);
$('fbText').addEventListener('paste', (e) => {
  const it = [...(e.clipboardData?.items || [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
  if (it) { e.preventDefault(); fbSetFile(it.getAsFile()); }
});
$('fbNew').onclick = () => { fb.cur = null; $('fbText').value = ''; fbSetFile(null); fbRenderThread(); fbDrawList(); };
document.querySelectorAll('#fbFilter [data-f]').forEach((b) => b.onclick = () => {
  fb.filter = b.dataset.f;
  document.querySelectorAll('#fbFilter [data-f]').forEach((x) => x.classList.toggle('on', x === b));
  fbDrawList();
});
$('fbSend').onclick = async () => {
  const text = $('fbText').value.trim(); const file = fb.file;
  if (!text && !file) { fbErr('Напишите сообщение или прикрепите скриншот.'); return; }
  $('fbSend').disabled = true; fbErr('', false);
  try {
    const me = await accountInfo();
    let path = null;
    if (file) {
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      path = `${me.id}/${crypto.randomUUID()}.${ext}`;
      await authFetch('/storage/v1/object/feedback/' + path, { raw: file, type: file.type });
    }
    const threadId = await fbRpc('fb_send', { p_thread: fb.cur ? fb.cur.id : null, p_body: text, p_image: path });
    $('fbText').value = ''; fbSetFile(null);
    await fbOpen(threadId);
  } catch (e) { fbErr(String(e.message || e)); }
  finally { $('fbSend').disabled = false; }
};
function fbIsOpen() { return !$('fbPanel').hidden; }
$('fbFab').onclick = () => { const open = !fbIsOpen(); $('fbPanel').hidden = !open; if (open) { fbOpenTab(); setTimeout(() => $('fbText').focus(), 50); } };
$('fbClose').onclick = () => { $('fbPanel').hidden = true; };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && fbIsOpen() && !document.querySelector('dialog[open]')) $('fbPanel').hidden = true; });
setInterval(() => { if (fbIsOpen()) fbOpenTab(); }, 30000);
setInterval(async () => { if (!fbIsOpen() && await accountInfo()) fbLoadList().catch(() => {}); }, 60000);

$('accCopy').onclick = async () => { try { await navigator.clipboard.writeText($('accId').textContent); $('accCopy').textContent = 'Скопировано'; setTimeout(() => ($('accCopy').textContent = 'Скопировать'), 1500); } catch {} };
chrome.storage.onChanged.addListener((ch) => { if (ch.runtime && JSON.stringify((ch.runtime.newValue || {}).cloud) !== JSON.stringify((ch.runtime.oldValue || {}).cloud)) renderCloud(); });

async function init() {
  try { $('ver').textContent = 'Версия ' + chrome.runtime.getManifest().version; } catch {}
  cfg = await getConfig();
  if (!cfg.templates || !Object.keys(cfg.templates).length) cfg.templates = { main: DEFAULT_TEMPLATE };
  $('vars').value = varsToText(cfg.variables);
  cfg.exchange = cfg.exchange || {}; cfg.exchange.partners = cfg.exchange.partners || []; cfg.exchange.our = cfg.exchange.our || {};
  renderTpls(); renderSettings(); renderOur(); renderPartners();
  catalog = initCatalog(() => cfg, save, renderPartners, uid);
  renderCloud(); renderAuth(); renderNews(false); send({ type: 'cloudPing' }).then(() => { renderCloud(); renderNews(false); }).catch(() => {});
}
init();


// ---------- замер скорости
const fmtDur = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return (h ? h + ' ч ' : '') + (h || m ? m + ' мин ' : '') + sec + ' с';
};
let benchTimer = null;
async function renderBench() {
  const rt = await getRuntime(); const b = rt.bench; const out = $('benchOut'); if (!out) return;
  clearInterval(benchTimer); out.textContent = '';
  if (!b || !b.startedAt) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = 'Замер не запущен. Нажмите «Начать замер», затем запустите «Сделать обмены сейчас» или включите расписание.'; out.appendChild(h); return; }
  const done = !!b.finishedAt;
  const big = document.createElement('div'); big.className = 'bn-big' + (done ? ' bn-done' : '');
  const tile = (id, label) => { const d = document.createElement('div'); const bb = document.createElement('b'); bb.id = id; const sp = document.createElement('span'); sp.textContent = label; d.append(bb, sp); big.appendChild(d); };
  tile('bnCount', 'реклам отправлено'); tile('bnWall', done ? 'всего времени' : 'прошло времени'); tile('bnWork', 'работа бота'); tile('bnAvg', 'в среднем на рекламу');
  const line = document.createElement('div'); line.className = 'bn-line'; const fill = document.createElement('i'); line.appendChild(fill);
  const note = document.createElement('div'); note.className = 'hint'; note.id = 'bnNote';
  out.append(big, line, note);
  const paint = () => {
    const end = b.finishedAt || Date.now(); const wall = end - b.startedAt;
    $('bnCount').textContent = `${b.count} из ${b.target}`;
    $('bnWall').textContent = fmtDur(wall); $('bnWork').textContent = fmtDur(b.workMs);
    $('bnAvg').textContent = b.count ? fmtDur(b.workMs / b.count) : '—';
    fill.style.width = Math.min(100, (b.count / b.target) * 100) + '%';
    if (done) note.textContent = `${b.target} реклам за ${fmtDur(wall)}. «Всего времени» включает паузы между публикациями и ожидание расписания, «работа бота» только время самих публикаций.`;
    else if (b.count) note.textContent = `Осталось ${b.target - b.count}. При такой скорости работы бота нужно ещё около ${fmtDur((b.workMs / b.count) * (b.target - b.count))} чистой работы, плюс паузы.`;
    else note.textContent = 'Ждём первую успешную рекламу…';
  };
  paint(); if (!done) benchTimer = setInterval(paint, 1000);
}
$('benchStart').onclick = async () => {
  const n = Math.max(1, Number($('benchTarget').value) || 100);
  await patchRuntime({ bench: { startedAt: Date.now(), target: n, count: 0, workMs: 0, finishedAt: null } }); renderBench();
};
$('benchReset').onclick = async () => { await patchRuntime({ bench: null }); renderBench(); };
renderBench();
chrome.storage.onChanged.addListener((ch) => { if (ch.runtime) { renderBench(); renderRun(); } });
// бот сам убирает неподходящих партнёров и меняет пару настроек: подхватываем, чтобы открытая страница не вернула старое
chrome.storage.onChanged.addListener((ch) => {
  if (!ch.config || !cfg || !ch.config.newValue) return;
  if (JSON.stringify(ch.config.newValue) === lastSaved) return;
  const nv = ch.config.newValue;
  cfg.exchange.partners = (nv.exchange || {}).partners || cfg.exchange.partners;
  if (nv.settings) { cfg.settings.captchaMode = nv.settings.captchaMode; $('captchaMode').value = nv.settings.captchaMode; }
  renderPartners(); if (catalog) catalog.draw();
});
// ---------- ход прогона (журнал)
async function renderRun() {
  const r = (await getRuntime()).run; const box = $('runBox');
  if (!r) { box.style.display = 'none'; return; }
  box.style.display = '';
  const tgt = Math.max(r.target || 0, r.ok || 0);
  $('runCount').textContent = `${r.ok || 0} из ${tgt}`;
  $('runLbl').textContent = (r.dry ? 'пробных обменов' : 'обменов') + (r.active ? '' : ' · прогон завершён');
  const sec = Math.round(((r.active ? Date.now() : (r.endedAt || Date.now())) - r.startedAt) / 1000);
  const tm = sec >= 60 ? `${Math.floor(sec / 60)} мин ${sec % 60} с` : `${sec} с`;
  $('runSide').textContent = `неудач: ${r.bad || 0} · идёт ${tm}` + (r.ok ? ` · ≈${Math.round(sec / r.ok)} с на рекламу` : '') + (r.want && r.due < r.want ? ` · подходящих партнёров только ${r.due}` : '');
  const den = Math.max(1, tgt + (r.bad || 0));
  $('runOk').style.width = Math.min(100, (r.ok || 0) / Math.max(1, tgt) * 100 * (tgt / den)) + '%';
  $('runBad').style.width = Math.min(100, (r.bad || 0) / den * 100) + '%';
  $('runNow').textContent = r.active ? (r.current ? `Сейчас: «${r.current}»` : 'Готовлю следующего партнёра…') : (r.endedAt ? 'Закончен в ' + new Date(r.endedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '');
}
setInterval(() => { if (document.getElementById('s-log').classList.contains('on')) renderRun(); }, 1000);

// ---------- пожелания и предсказания Ворона в меню
// ---------- новогоднее оформление (15 декабря — 14 января; снежинка внизу меню выключает)
const festive = applyFestive({ raven: document.querySelector('.face.front .raven'), ravenSrc: 'icons/raven_ny.svg',
  garlandHost: document.querySelector('.side'), countHost: $('omen').parentNode && document.querySelector('.side'), countAfter: $('omen'),
  toggleHost: document.querySelector('.side-foot'), gameHost: document.querySelector('.side-foot'), snowCount: 45 });
startOmen($('omenText'), $('omen'), 40000, { festive });

// кнопка «Привязать почту» во всплывающем окне: открываем «Ещё» → «Аккаунт» и ставим курсор в поле почты
(async () => {
  try {
    const { goAcc } = await chrome.storage.local.get('goAcc');
    if (goAcc && Date.now() - goAcc < 15000) { document.querySelector('[data-t=more]')?.click(); showSetGroup('acc'); setTimeout(() => $('authMail').focus(), 100); }
    await chrome.storage.local.remove('goAcc');
  } catch {}
})();
