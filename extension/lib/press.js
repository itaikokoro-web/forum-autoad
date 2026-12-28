// Журнал запусков для кабинета: какую кнопку нажали, когда и чем кончилось. Запись уходит сразу при нажатии,
// потом к ней дописывается результат. Тексты, логины и пароли не передаются.
import { identity, rpc } from './cloud.js';

const MAX = 200; let chain = Promise.resolve();
const locked = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
const getQ = async () => (await chrome.storage.local.get('pq')).pq || [];
// из причин убираем адреса страниц и имена входа
export const cleanReason = (s) => String(s || '').replace(/https?:\/\/\S+/g, '').replace(/ как «[^»]*»/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);

const put = (it) => locked(async () => { const q = (await getQ()).filter((x) => x.eid !== it.eid); q.push(it); await chrome.storage.local.set({ pq: q.slice(-MAX) }); });
// одно нажатие: update({ ok, bad }) — ход, end({ outcome, reason, ok, bad }) — итог
export async function press(action, info = {}) {
  let it = { eid: crypto.randomUUID().replace(/-/g, '').slice(0, 20), rev: 1, ts: Date.now(), action, dry: !!info.dry, want: info.want || null, target: info.target || null,
    outcome: info.outcome || 'started', v: chrome.runtime.getManifest().version };
  const step = (p) => { it = { ...it, ...p, rev: it.rev + 1, ms: Date.now() - it.ts }; if (it.reason) it.reason = cleanReason(it.reason); return put(it); };
  await put(it); flushPresses(true).catch(() => {});
  return { update: step, end: async (p) => { await step({ outcome: 'done', ...p }); flushPresses(true).catch(() => {}); } };
}
let flushing = null, nextTry = 0;
export function flushPresses(force = false) {
  if (flushing) return flushing.then(() => (force ? flushPresses() : 0));
  if (!force && Date.now() < nextTry) return Promise.resolve(0);
  flushing = (async () => {
    try {
      const part = (await getQ()).slice(0, 100); if (!part.length) return 0;
      const { id, secret } = await identity();
      await rpc('ext_press', { p_id: id, p_secret: secret, p_items: part });
      const sent = new Map(part.map((x) => [x.eid, x.rev]));   // если за время отправки запись обновилась, она остаётся в очереди
      await locked(async () => { await chrome.storage.local.set({ pq: (await getQ()).filter((x) => sent.get(x.eid) !== x.rev) }); });
      return part.length;
    } catch { nextTry = Date.now() + 10 * 60e3; return 0; }
    finally { flushing = null; }
  })();
  return flushing;
}
