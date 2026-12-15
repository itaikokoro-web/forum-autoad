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
