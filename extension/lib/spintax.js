// {вариант1|вариант2} и {{переменная}}
export function substitute(text, vars) {
  return text.replace(/\{\{\s*([\w.\-]+)\s*\}\}/g, (m, k) => {
    if (!(k in vars)) throw new Error(`Переменная {{${k}}} не задана`);
    return String(vars[k]);
  });
}
export function spin(text) {
  const re = /\{([^{}]*)\}/;
  let m;
  while ((m = re.exec(text))) {
    const o = m[1].split('|');
    text = text.slice(0, m.index) + o[Math.floor(Math.random() * o.length)] + text.slice(m.index + m[0].length);
  }
  return text;
}
export const render = (tpl, vars) => spin(substitute(tpl, vars)).trim();
export function countVariants(text) {
  const re = /\{([^{}]*)\}/;
  let total = 1, m;
  while ((m = re.exec(text))) {
    total *= m[1].split('|').length;
    text = text.slice(0, m.index) + 'x' + text.slice(m.index + m[0].length);
  }
  return total;
}
export function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// Шаблон ответа партнёру должен содержать {{our_ad}}: на это место бот ставит листовку по очереди. Если вместо метки туда
// вписан готовый баннер, у партнёров всегда стоял бы он, какая бы листовка ни была выбрана. Возвращает шаблон с меткой.
// how: ok — метка была; ad — в шаблоне нашли одну из листовок; banner — нашли баннер; added — рекламы не было, метка добавлена в начало.
// Пользователю ничего менять не нужно, его шаблон в настройках остаётся как был.
export function flyerTemplate(tpl, ads, ourUrl) {
  tpl = String(tpl || '');
  if (/\{\{\s*our_ad\s*\}\}/.test(tpl)) return { tpl, how: 'ok' };
  const M = '{{our_ad}}';
  for (const a of [...ads].sort((x, y) => y.length - x.length)) if (a && tpl.includes(a)) return { tpl: tpl.split(a).join(M), how: 'ad' };
  const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
  const our = hostOf(ourUrl); let n = 0;
  const re = /(?:\[(align|center)[^\]]*\]\s*)?\[url=["']?([^\]"']+)["']?\]\s*\[img[^\]]*\][^\[]*\[\/img\]\s*\[\/url\](?:\s*\[\/(?:align|center)\])?/gi;
  const out = tpl.replace(re, (m, _w, u) => (our && hostOf(u) === our ? (n++ ? '' : M) : m));
  if (n) return { tpl: out, how: 'banner' };
  // баннер ведёт на другой адрес форума (старый домен, сокращённая ссылка) или стоит без ссылки: берём первый баннер шаблона
  for (const r of [new RegExp(re.source, 'i'), /\[img[^\]]*\][^\[]*\[\/img\]/i]) if (r.test(tpl)) return { tpl: tpl.replace(r, () => M), how: 'banner' };
  return { tpl: M + '\n\n' + tpl, how: 'added' };   // рекламы в шаблоне нет совсем: ставим листовку в начало
}
