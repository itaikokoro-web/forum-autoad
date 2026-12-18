// «Ворон и подарки» — новогодняя мини-игра. Ловите подарки, не хватайте угольки.
const BEST_KEY = 'ad_game_best';
const $ = (id) => document.getElementById(id);
const cv = $('c'), ctx = cv.getContext('2d');
const raven = new Image(); raven.src = 'icons/raven_ny.svg';

let W = 0, H = 0, dpr = 1, bg = null;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const getBest = () => { try { return +localStorage.getItem(BEST_KEY) || 0; } catch { return 0; } };
const setBest = (v) => { try { localStorage.setItem(BEST_KEY, String(v)); } catch {} };

// ── фон: ночное небо, звёзды, холмы с ёлками (рисуется один раз на размер окна)
const stars = [];
function buildBg() {
  bg = document.createElement('canvas'); bg.width = W * dpr; bg.height = H * dpr;
  const g = bg.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#10132a'); sky.addColorStop(.6, '#232a4a'); sky.addColorStop(1, '#3b2f52');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // луна
  const mx = W * .82, my = H * .16;
  const glow = g.createRadialGradient(mx, my, 10, mx, my, 120);
  glow.addColorStop(0, 'rgba(243,215,122,.35)'); glow.addColorStop(1, 'rgba(243,215,122,0)');
  g.fillStyle = glow; g.fillRect(mx - 130, my - 130, 260, 260);
  g.fillStyle = '#f6e7b4'; g.beginPath(); g.arc(mx, my, 34, 0, 7); g.fill();
  g.fillStyle = '#232a4a'; g.beginPath(); g.arc(mx + 14, my - 8, 30, 0, 7); g.fill();
  // холмы
  const hill = (y, amp, col, trees) => {
    g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
    const pts = [];
    for (let x = 0; x <= W + 40; x += 40) { const yy = y + Math.sin(x / 170 + amp) * 22 + Math.sin(x / 63) * 6; pts.push([x, yy]); g.lineTo(x, yy); }
    g.lineTo(W, H); g.closePath(); g.fill();
    for (let i = 0; i < trees; i++) {
      const [x, yy] = pts[Math.floor(Math.random() * pts.length)]; const s = rnd(14, 30);
      g.fillStyle = col; g.beginPath(); g.moveTo(x, yy - s * 2.2); g.lineTo(x - s * .7, yy + 2); g.lineTo(x + s * .7, yy + 2); g.fill();
      g.fillStyle = 'rgba(230,240,246,.5)'; g.beginPath(); g.moveTo(x, yy - s * 2.2); g.lineTo(x - s * .25, yy - s * 1.4); g.lineTo(x + s * .25, yy - s * 1.4); g.fill();
    }
  };
  hill(H * .78, 0, '#2a2f4d', 14);
  hill(H * .88, 2, '#1c2036', 9);
  // снег на земле
  g.fillStyle = '#d9e6ee'; g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W + 30; x += 30) g.lineTo(x, H - 26 + Math.sin(x / 90) * 5);
  g.lineTo(W, H); g.closePath(); g.fill();
  stars.length = 0;
  for (let i = 0; i < 90; i++) stars.push({ x: Math.random() * W, y: Math.random() * H * .6, r: rnd(.5, 1.6), p: Math.random() * 7 });
}
const snow = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: rnd(.8, 2.6), s: rnd(.3, 1), w: Math.random() * 7 }));

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); buildBg();
  player.y = H - 100; player.x = clamp(player.x || W / 2, 50, W - 50); player.tx = player.x;
}

// ── игрок и предметы
const player = { x: 0, y: 0, tx: 0, size: 104, keyV: 0, tilt: 0 };
const TYPES = {
  gift:  { pts: 1, good: true,  r: 17 },
  ball:  { pts: 2, good: true,  r: 15 },
  star:  { pts: 5, good: true,  r: 18 },
  mand:  { pts: 0, good: true,  r: 14 },
  coal:  { pts: 0, good: false, r: 16 },
};
const GIFT_COLORS = [['#d9505f', '#f3d77a'], ['#4d869b', '#f6e7b4'], ['#9fd18b', '#d9505f'], ['#c99ae0', '#f3d77a'], ['#e8c15a', '#d9505f']];
const BALL_COLORS = ['#d9505f', '#88bac8', '#e8c15a', '#c99ae0', '#9fd18b'];

let items = [], parts = [], texts = [];
let st = 'start', score = 0, lives = 3, combo = 0, t = 0, spawnT = 0, magnet = 0, hurt = 0, shake = 0, newBest = false;

function pickType() {
  const level = Math.min(1, t / 150);              // за 2,5 минуты игра выходит на максимум
  const coal = .12 + level * .2;
  const r = Math.random();
  if (r < coal) return 'coal';
  if (r < coal + .025) return 'star';
  if (r < coal + .04 && lives < 5) return 'mand';
  if (r < coal + .3) return 'ball';
  return 'gift';
}
function spawn() {
  const type = pickType(), d = TYPES[type];
  const level = Math.min(1, t / 150);
  items.push({ type, x: rnd(30, W - 30), y: -30, vy: rnd(2.1, 2.9) + level * 3.2 + (type === 'coal' ? .4 : 0), vx: 0, rot: rnd(0, 6), vr: rnd(-.04, .04), r: d.r,
    col: type === 'gift' ? GIFT_COLORS[Math.floor(Math.random() * GIFT_COLORS.length)] : BALL_COLORS[Math.floor(Math.random() * BALL_COLORS.length)], sway: Math.random() * 7 });
}
const mult = () => 1 + Math.min(4, Math.floor(combo / 8));

function burst(x, y, col, n = 14) {
  for (let i = 0; i < n; i++) { const a = rnd(0, 6.28), v = rnd(1, 4.5); parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.5, life: 1, col, r: rnd(1.5, 3.5) }); }
}
function floatText(x, y, s, col) { texts.push({ x, y, s, col, life: 1 }); }

function catchItem(it) {
  const d = TYPES[it.type];
  if (!d.good) {
    if (hurt > 0) return;
    lives--; combo = 0; hurt = 1.2; shake = 14;
    burst(it.x, it.y, '#ff7a4d', 22); floatText(it.x, it.y - 20, 'ой!', '#ff9a7a');
    if (lives <= 0) gameOver();
    return;
  }
  combo++;
  if (it.type === 'mand') { lives = Math.min(5, lives + 1); burst(it.x, it.y, '#f5a23a', 16); floatText(it.x, it.y - 20, '+1 ♥', '#f5a23a'); return; }
  const add = d.pts * mult(); score += add;
  if (it.type === 'star') { magnet = 6; burst(it.x, it.y, '#f3d77a', 26); floatText(it.x, it.y - 24, `+${add} магнит!`, '#f3d77a'); }
  else { burst(it.x, it.y, it.type === 'gift' ? it.col[1] : it.col, 12); floatText(it.x, it.y - 20, `+${add}`, '#f3d77a'); }
}

// ── рисование
function drawStar(x, y, r, rot) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = rot + i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * .45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath();
}
function drawItem(it) {
  ctx.save(); ctx.translate(it.x, it.y);
  if (it.type === 'gift') {
    ctx.rotate(it.rot * .3); const s = it.r;
    ctx.fillStyle = it.col[0]; ctx.beginPath(); ctx.roundRect(-s, -s * .8, s * 2, s * 1.8, 4); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(-s, -s * .8, s * 2, s * .5);
    ctx.fillStyle = it.col[1]; ctx.fillRect(-s * .18, -s * .8, s * .36, s * 1.8); ctx.fillRect(-s, -s * .25, s * 2, s * .32);
    ctx.beginPath(); ctx.ellipse(-s * .38, -s * .95, s * .4, s * .22, -.5, 0, 7); ctx.ellipse(s * .38, -s * .95, s * .4, s * .22, .5, 0, 7); ctx.fill();
  } else if (it.type === 'ball') {
    ctx.fillStyle = '#b7c2cc'; ctx.fillRect(-4, -it.r - 6, 8, 6);
    const g = ctx.createRadialGradient(-it.r * .35, -it.r * .35, 2, 0, 0, it.r);
    g.addColorStop(0, '#fff'); g.addColorStop(.25, it.col); g.addColorStop(1, shade(it.col));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, it.r, 0, 7); ctx.fill();
  } else if (it.type === 'star') {
    ctx.shadowColor = '#f3d77a'; ctx.shadowBlur = 18; ctx.fillStyle = '#f3d77a';
    drawStar(0, 0, it.r, it.rot); ctx.fill();
  } else if (it.type === 'mand') {
    const g = ctx.createRadialGradient(-4, -4, 2, 0, 0, it.r); g.addColorStop(0, '#ffc36b'); g.addColorStop(1, '#e8761e');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, it.r, 0, 7); ctx.fill();
    ctx.fillStyle = '#5fa463'; ctx.beginPath(); ctx.ellipse(5, -it.r + 1, 7, 3.5, -.5, 0, 7); ctx.fill();
  } else {
    ctx.rotate(it.rot); ctx.shadowColor = '#ff5a2a'; ctx.shadowBlur = 12;
    ctx.fillStyle = '#26232b'; ctx.beginPath();
    const r = it.r; ctx.moveTo(-r, -r * .2); ctx.lineTo(-r * .4, -r); ctx.lineTo(r * .5, -r * .8); ctx.lineTo(r, 0); ctx.lineTo(r * .4, r * .9); ctx.lineTo(-r * .6, r * .8); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = '#ff6a3a';
    ctx.fillRect(-r * .3, -r * .2, 3, 3); ctx.fillRect(r * .2, r * .3, 2.5, 2.5); ctx.fillRect(-r * .1, r * .4, 2, 2);
  }
  ctx.restore();
}
function shade(hex) { const n = parseInt(hex.slice(1), 16); const f = (v) => Math.max(0, Math.floor(v * .55)); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; }

function draw(now) {
  ctx.save();
  if (shake > 0) ctx.translate(rnd(-shake, shake), rnd(-shake, shake));
  ctx.drawImage(bg, 0, 0, W, H);
  for (const s of stars) { ctx.globalAlpha = .4 + .4 * Math.sin(now / 600 + s.p); ctx.fillStyle = '#e6eef2'; ctx.fillRect(s.x, s.y, s.r, s.r); }
  ctx.globalAlpha = 1;
  for (const f of snow) { ctx.fillStyle = 'rgba(214,232,240,.55)'; ctx.beginPath(); ctx.arc(f.x * W, f.y * H, f.r, 0, 7); ctx.fill(); }
  for (const it of items) drawItem(it);
  // магнит
  if (magnet > 0) {
    ctx.strokeStyle = `rgba(243,215,122,${.25 + .15 * Math.sin(now / 120)})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(player.x, player.y - 10, 70 + 6 * Math.sin(now / 200), 0, 7); ctx.stroke();
  }
  // ворон
  const sz = player.size;
  ctx.save(); ctx.translate(player.x, player.y); ctx.rotate(player.tilt);
  if (hurt > 0 && Math.floor(now / 90) % 2) ctx.globalAlpha = .35;
  if (raven.complete) ctx.drawImage(raven, -sz / 2, -sz / 2, sz, sz);
  ctx.restore();
  for (const p of parts) { ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.font = '600 20px Jost, sans-serif'; ctx.textAlign = 'center';
  for (const tx of texts) { ctx.globalAlpha = Math.max(0, tx.life); ctx.fillStyle = tx.col; ctx.fillText(tx.s, tx.x, tx.y); }
  ctx.globalAlpha = 1;
  if (hurt > .9) { ctx.fillStyle = `rgba(217,80,95,${(hurt - .9) * .8})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

// ── шаг игры
function update(dt) {
  const k = dt / 16.7;
  for (const f of snow) { f.y += f.s * .0012 * k; f.w += .02 * k; f.x += Math.sin(f.w) * .0004 * k; if (f.y > 1.02) { f.y = -.02; f.x = Math.random(); } }
  for (const p of parts) { p.x += p.vx * k; p.y += p.vy * k; p.vy += .12 * k; p.life -= .025 * k; }
  parts = parts.filter((p) => p.life > 0);
  for (const tx of texts) { tx.y -= .8 * k; tx.life -= .018 * k; }
  texts = texts.filter((x) => x.life > 0);
  if (shake > 0) shake = Math.max(0, shake - .8 * k);
  if (hurt > 0 && st !== 'pause') hurt -= dt / 1000;
  if (st !== 'play') return;

  t += dt / 1000;
  if (magnet > 0) magnet -= dt / 1000;
  // движение ворона: клавиши или мышь
  if (player.keyV) player.tx = clamp(player.tx + player.keyV * 11 * k, 50, W - 50);
  const prev = player.x;
  player.x += (player.tx - player.x) * Math.min(1, .22 * k);
  player.tilt = clamp((player.x - prev) * .02, -.3, .3);

  const level = Math.min(1, t / 150);
  spawnT -= dt;
  if (spawnT <= 0) { spawn(); spawnT = rnd(.75, 1.15) * (850 - level * 520); }

  const top = player.y - player.size * .42, bottom = player.y + player.size * .1, half = player.size * .48;
  for (const it of items) {
    it.sway += .05 * k;
    if (magnet > 0 && TYPES[it.type].good && it.y > H * .25) it.x += (player.x - it.x) * .06 * k;
    else it.x += Math.sin(it.sway) * .4 * k;
    it.y += it.vy * k; it.rot += it.vr * k * (it.type === 'star' ? 3 : 1);
    if (!it.dead && it.y + it.r > top && it.y - it.r < bottom && Math.abs(it.x - player.x) < half) { it.dead = true; catchItem(it); }
    if (!it.dead && it.y - it.r > H) { it.dead = true; if (TYPES[it.type].good && it.type !== 'mand') combo = 0; }
  }
  items = items.filter((i) => !i.dead);
  hud();
}

// ── интерфейс
let lastHud = '';
function hud() {
  const m = mult();
  const s = `${score}|${lives}|${combo}|${m}`;
  if (s === lastHud) return; lastHud = s;
  $('score').textContent = score;
  $('lives').textContent = '♥'.repeat(Math.max(0, lives)) + '♡'.repeat(Math.max(0, 3 - lives));
  $('combo').textContent = m > 1 ? `серия ${combo} · очки ×${m}` : combo >= 3 ? `серия ${combo}` : '';
  $('bestHud').textContent = Math.max(getBest(), score);
}

const SAYS_GOOD = ['Кар! Вот это улов!', 'Дед Мороз нервно курит в сторонке.', 'Столько подарков — придётся заводить второй мешок.', 'Новый рекорд! Каркну об этом на всех форумах.', 'Мандарины в честь победителя!'];
const SAYS = ['Кар. Угольки — не подарки, запомним.', 'Ещё разок? Подарки сами себя не поймают.', 'Неплохо! Но Ворон верит, что можно лучше.', 'Уголёк в клюве — к счастью. Наверное.', 'Даже Снегурочка иногда роняет подарки.', 'Кар-р. Перерыв на чай с мандаринкой — и снова в бой.'];

function start() {
  items = []; parts = []; texts = []; score = 0; lives = 3; combo = 0; t = 0; spawnT = 400; magnet = 0; hurt = 0; newBest = false; lastHud = '';
  st = 'play'; $('start').hidden = true; $('over').hidden = true; $('pause').hidden = true; hud();
}
function gameOver() {
  st = 'over';
  const best = getBest();
  newBest = score > best; if (newBest) setBest(score);
  $('final').textContent = score;
  $('overTitle').textContent = newBest ? 'Новый рекорд!' : 'Игра окончена';
  $('bestLine').textContent = newBest ? (best ? `Прошлый рекорд был ${best}` : '') : `Рекорд: ${best}`;
  const list = newBest ? SAYS_GOOD : SAYS;
  $('say').textContent = '«' + list[Math.floor(Math.random() * list.length)] + '»';
  setTimeout(() => { $('over').hidden = false; }, 500);
}
function togglePause() {
  if (st === 'play') { st = 'pause'; $('pause').hidden = false; }
  else if (st === 'pause') { st = 'play'; $('pause').hidden = true; last = performance.now(); }
}

// ── управление
addEventListener('mousemove', (e) => { player.tx = clamp(e.clientX, 50, W - 50); });
addEventListener('touchmove', (e) => { player.tx = clamp(e.touches[0].clientX, 50, W - 50); e.preventDefault(); }, { passive: false });
const keys = new Set();
const keyDir = () => (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0);
addEventListener('keydown', (e) => {
  const c = e.code;
  if (c === 'ArrowLeft' || c === 'KeyA') { keys.add('l'); player.keyV = keyDir(); e.preventDefault(); }
  else if (c === 'ArrowRight' || c === 'KeyD') { keys.add('r'); player.keyV = keyDir(); e.preventDefault(); }
  else if (c === 'Space' || c === 'Enter' || c === 'Escape' || c === 'KeyP') {
    e.preventDefault();
    if (st === 'start' || (st === 'over' && !$('over').hidden)) { if (c !== 'Escape') start(); }
    else togglePause();
  }
});
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.delete('l');
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.delete('r');
  player.keyV = keyDir();
});
$('go').addEventListener('click', start);
$('again').addEventListener('click', start);
$('pause').addEventListener('click', togglePause);
document.addEventListener('visibilitychange', () => { if (document.hidden && st === 'play') togglePause(); });
addEventListener('blur', () => { if (st === 'play') togglePause(); });
addEventListener('resize', resize);

let last = performance.now();
function loop(now) {
  const dt = Math.min(50, now - last); last = now;
  update(dt); draw(now);
  requestAnimationFrame(loop);
}
resize(); $('bestHud').textContent = getBest(); hud();
requestAnimationFrame(loop);
// для проверок: состояние игры
window.__game = { get st() { return st; }, get score() { return score; }, get lives() { return lives; }, get items() { return items.length; }, start, player };
