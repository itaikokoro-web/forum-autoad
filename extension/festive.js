// Новогоднее оформление: ворон в колпаке, снег, гирлянда, отсчёт до Нового года и праздничные предсказания.
// Включается само с 15 декабря по 14 января; выключается снежинкой внизу меню (выбор хранится в localStorage).
const KEY = 'ad_festive';

export function festiveSeason(d = new Date()) {
  const m = d.getMonth(), day = d.getDate();
  return (m === 11 && day >= 15) || (m === 0 && day <= 14);
}
export function festiveOn(d = new Date()) {
  if (!festiveSeason(d)) return false;
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
function setFestive(on) { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch {} }

const plural = (n, a, b, c) => { const t = n % 10, h = n % 100; return t === 1 && h !== 11 ? a : t >= 2 && t <= 4 && (h < 12 || h > 14) ? b : c; };
export function countdownText(d = new Date()) {
  if (d.getMonth() === 0) return `С Новым ${d.getFullYear()} годом!`;
  const ny = new Date(d.getFullYear() + 1, 0, 1);
  const ms = ny - d;
  const days = Math.floor(ms / 864e5);
  if (days >= 1) return `До Нового года ${days} ${plural(days, 'день', 'дня', 'дней')}`;
  const h = Math.floor(ms / 36e5), m = Math.floor((ms % 36e5) / 6e4);
  return h > 0 ? `До Нового года ${h} ч ${m} мин` : `До Нового года ${Math.max(1, m)} мин!`;
}

// Снег: лёгкий холст поверх страницы, не мешает кликам; замирает, когда вкладка скрыта
export function startSnow(host = document.body, { count = 40, zIndex = 40 } = {}) {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const c = document.createElement('canvas');
  c.className = 'ny-snow';
  c.style.cssText = `position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:${zIndex}`;
  host.appendChild(c);
  const ctx = c.getContext('2d');
  let W = 0, H = 0, raf = 0;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = () => { W = c.clientWidth; H = c.clientHeight; c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); window.addEventListener('resize', size);
  const flakes = Array.from({ length: count }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 0.8 + Math.random() * 2.2, s: 0.25 + Math.random() * 0.7, w: Math.random() * Math.PI * 2, a: 0.35 + Math.random() * 0.5 }));
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(50, now - last) / 16.7; last = now;
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.s * dt; f.w += 0.02 * dt; f.x += Math.sin(f.w) * 0.35 * dt;
      if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
      if (f.x > W + 4) f.x = -4; else if (f.x < -4) f.x = W + 4;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(190,218,228,${f.a})`; ctx.fill();
    }
    raf = requestAnimationFrame(step);
  };
  const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(step); } };
  document.addEventListener('visibilitychange', vis); vis();
  return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', vis); window.removeEventListener('resize', size); c.remove(); };
}

// Гирлянда: ряд лампочек в цветах интерфейса плюс тёплые праздничные
export function garland(host, n = 14) {
  const g = document.createElement('div');
  g.className = 'ny-garland'; g.setAttribute('aria-hidden', 'true');
  const colors = ['#e8c15a', '#d9505f', '#88BAC8', '#9fd18b', '#e8c15a', '#c99ae0', '#88BAC8'];
  for (let i = 0; i < n; i++) {
    const b = document.createElement('i');
    b.style.setProperty('--c', colors[i % colors.length]);
    b.style.animationDelay = `${(i % 3) * 0.6}s`;
    g.appendChild(b);
  }
  host.prepend(g);
  return g;
}

// Всё вместе. opts: { raven: <img>, ravenSrc, garlandHost, countHost, snowCount, toggleHost }
export function applyFestive(opts = {}) {
  const season = festiveSeason();
  if (!season) return false;
  // переключатель-снежинка (виден весь сезон, даже если оформление выключено)
  if (opts.toggleHost) {
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'ny-toggle';
    const paint = () => { const on = festiveOn(); t.textContent = on ? '❄ праздник' : '❄ без снега'; t.title = on ? 'Выключить новогоднее оформление' : 'Включить новогоднее оформление'; t.classList.toggle('on', on); };
    paint();
    t.addEventListener('click', () => { setFestive(!festiveOn()); location.reload(); });
    const v = opts.toggleHost.querySelector('#ver');
    if (v) v.before(t); else opts.toggleHost.appendChild(t);
  }
  if (!festiveOn()) return false;
  document.documentElement.classList.add('festive');
  // мини-игра «Ворон и подарки»
  if (opts.gameHost) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ny-game'; b.textContent = '🎁 Ворон и подарки';
    b.title = 'Новогодняя мини-игра: ловите подарки, не хватайте угольки';
    b.addEventListener('click', () => {
      const url = chrome.runtime.getURL('game.html');
      try { chrome.tabs.create({ url }); } catch { window.open(url, '_blank'); }
    });
    const before = opts.gameBefore || opts.gameHost.querySelector('.ny-toggle');
    if (before && before.parentNode) before.before(b); else opts.gameHost.appendChild(b);
  }
  if (opts.raven && opts.ravenSrc) opts.raven.src = opts.ravenSrc;
  if (opts.garlandHost) garland(opts.garlandHost);
  if (opts.countHost) {
    const el = document.createElement('div');
    el.className = 'ny-count';
    const paint = () => { el.textContent = countdownText(); };
    paint(); setInterval(paint, 60000);
    if (opts.countAfter && opts.countAfter.parentNode) opts.countAfter.after(el); else opts.countHost.appendChild(el);
  }
  startSnow(document.body, { count: opts.snowCount || 40 });
  return true;
}
