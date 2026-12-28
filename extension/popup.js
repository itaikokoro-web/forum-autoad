import { startOmen } from './wishes.js';
import { applyFestive } from './festive.js';
const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);

async function refresh() {
  const s = await send({ type: 'status' });
  if (!s) return;
  $('toggle').textContent = s.enabled ? 'Выключить расписание' : 'Включить расписание';
  $('toggle').className = s.enabled ? '' : 'pri';
  const hrs = `${s.hours[0]}:00–${s.hours[1]}:00`;
  const stEl = $('state'); stEl.textContent = s.busy ? 'работает…' : s.enabled ? 'включено' : 'выключено'; stEl.className = 'state' + (s.enabled || s.busy ? ' on' : '');
  const em = s.email || {}, mb = $('mailban');
  mb.classList.toggle('on', !!em.need); mb.classList.toggle('bad', !!em.blocked);
  if (em.need) { const d = Math.max(1, Math.ceil(em.left / 864e5)); $('mailTxt').textContent = em.blocked ? 'Привяжите почту — без неё обмены не запускаются. Нужна для статистики; другим не показывается, рассылок нет.' : `Привяжите почту в течение ${d} дн.: она нужна для статистики, другим не показывается, рассылок нет.`; }
  $('sOk').textContent = s.todayOk; $('sDue').textContent = s.due;
  $('st').textContent = `Окно работы ${hrs}${s.activeNow ? '' : ' · сейчас вне окна'} · партнёров: ${s.jobs}`;
  const { log } = await chrome.storage.local.get('log');
  const lines = (log || []).slice(-30);
  const box = $('lg');
  box.innerHTML = '';
  for (const l of lines) {
    const d = document.createElement('div');
    d.className = l.level === 'ok' ? 'ok' : l.level === 'bad' ? 'bad' : l.level === 'warn' ? 'warn' : '';
    d.textContent = new Date(l.ts).toLocaleTimeString('ru-RU') + '  ' + l.text;
    box.appendChild(d);
  }
  box.scrollTop = box.scrollHeight;
}

$('toggle').onclick = async () => {
  const s = await send({ type: 'status' });
  await send({ type: 'toggle', enabled: !s.enabled });
  refresh();
};
$('dry').onclick = async () => { await send({ type: 'runNow', dry: true }); };
$('now').onclick = async () => {
  if (confirm('Сделать обмены с партнёрами, готовыми к обмену? Бот разместит их рекламу у вас и вашу у них.')) await send({ type: 'runNow', dry: false, scope: 'exchange' });
  else await send({ type: 'pressCancel', action: 'run' });
};
$('stop').onclick = () => send({ type: 'stop' });
$('mailBtn').onclick = () => { chrome.storage.local.set({ goAcc: Date.now() }); chrome.runtime.openOptionsPage(); };
$('opts').onclick = () => chrome.runtime.openOptionsPage();
chrome.storage.onChanged.addListener(refresh);
refresh();

const festive = applyFestive({ raven: document.querySelector('.top .raven'), ravenSrc: 'icons/raven_tile_ny.svg', snowCount: 18, gameHost: document.querySelector('.themes')?.parentNode, gameBefore: document.querySelector('.themes') });
startOmen(document.getElementById('omenText'), document.getElementById('omen'), 40000, { festive });
