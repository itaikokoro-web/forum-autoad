// Вход пользователя расширения (почта + пароль) через Supabase Auth.
// Пароль уходит только в Supabase и нигде не сохраняется. В хранилище расширения лежат токены сессии.
import { getRuntime, patchRuntime } from './store.js';
import { CLOUD, identity, cloudPing } from './cloud.js';

const base = () => CLOUD.url.replace(/\/+$/, '');
const on = () => !!(CLOUD.url && CLOUD.key);

async function call(path, { method = 'POST', body, token } = {}) {
  const r = await fetch(`${base()}${path}`, {
    method,
    headers: { apikey: CLOUD.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const t = await r.text();
  let data = null; try { data = t ? JSON.parse(t) : null; } catch { data = { raw: t }; }
  if (!r.ok) {
    const msg = (data && (data.msg || data.error_description || data.error || data.message)) || `ошибка ${r.status}`;
    const e = new Error(translate(String(msg))); e.status = r.status; throw e;
  }
  return data;
}

// Понятные сообщения вместо технических кодов Supabase
function translate(m) {
  const t = m.toLowerCase();
  if (t.includes('invalid login')) return 'Неверная почта или пароль.';
  if (t.includes('email not confirmed')) return 'Почта ещё не подтверждена. Откройте письмо от сервиса и перейдите по ссылке.';
  if (t.includes('already registered') || t.includes('already been registered') || t.includes('user already exists')) return 'Такая почта уже зарегистрирована. Войдите.';
  if (t.includes('password should be at least') || t.includes('weak password')) return 'Пароль слишком короткий: нужно не меньше 8 символов.';
  if (t.includes('invalid email')) return 'Почта указана неверно.';
  if (t.includes('rate limit') || t.includes('too many')) return 'Слишком много попыток. Подождите немного.';
  if (t.includes('already_linked')) return 'Эта установка уже привязана к другому аккаунту.';
  if (t.includes('not_signed_in')) return 'Сначала войдите в аккаунт.';
  if (t.includes('empty_message')) return 'Напишите сообщение или прикрепите скриншот.';
  if (t.includes('too_long')) return 'Сообщение слишком длинное: до 4000 знаков.';
  if (t.includes('not_found')) return 'Диалог не найден.';
  if (t.includes('bad_image')) return 'Этот файл нельзя прикрепить.';
  if (t.includes('payload too large') || t.includes('exceeded')) return 'Файл больше 5 МБ.';
  if (t.includes('bad_secret') || t.includes('bad_id')) return 'Установка не опознана. Попробуйте позже.';
  return m;
}

async function saveSession(d) {
  const exp = Date.now() + (Number(d.expires_in) || 3600) * 1000 - 60000;
  await patchRuntime({ cloudAuth: { access: d.access_token, refresh: d.refresh_token, exp, email: d.user?.email || '' } });
}

export async function accountInfo() {
  const a = (await getRuntime()).cloudAuth;
  if (!a || !a.access) return null;
  let id = '';
  try { id = JSON.parse(atob(a.access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || ''; } catch { /* токен не разобран */ }
  return { email: a.email || '', id };
}

// Регистрация. Если в Supabase включено подтверждение почты, сессии ещё нет: просим подтвердить.
export async function signUp(email, password) {
  if (!on()) throw new Error('Кабинет не настроен.');
  if (String(password).length < 8) throw new Error('Пароль слишком короткий: нужно не меньше 8 символов.');
  const d = await call('/auth/v1/signup', { body: { email, password } });
  if (d && d.access_token) { await saveSession(d); await linkInstall(); return { need_confirm: false }; }
  return { need_confirm: true };
}

// Вход: сохраняем токены, привязываем установку к аккаунту и обновляем данные из кабинета.
export async function signIn(email, password) {
  if (!on()) throw new Error('Кабинет не настроен.');
  const d = await call('/auth/v1/token?grant_type=password', { body: { email, password } });
  await saveSession(d);
  await linkInstall();
  return { email: d.user?.email || email };
}

export async function signOut() {
  await patchRuntime({ cloudAuth: null });
  try { await cloudPing(); } catch { /* без входа кабинет всё равно получает данные по ID */ }
}

// Свежий токен: если срок вышел, обновляем по refresh-токену.
async function freshToken() {
  const a = (await getRuntime()).cloudAuth;
  if (!a || !a.access) return null;
  if (a.exp > Date.now()) return a.access;
  try {
    const d = await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: a.refresh } });
    await saveSession(d);
    return d.access_token;
  } catch (e) {
    if ([400, 401, 403].includes(e.status)) await patchRuntime({ cloudAuth: null });   // сессия недействительна: нужно войти снова
    return null;   // нет сети или сервис недоступен: вход не сбрасываем
  }
}

// Привязка установки (ID и секрет) к аккаунту. Повторный вызов безопасен.
export async function linkInstall() {
  const token = await freshToken();
  if (!token) return { linked: false };
  const { id, secret } = await identity();
  try {
    await call('/rest/v1/rpc/ext_link', { body: { p_id: id, p_secret: secret }, token });
  } catch (e) {
    if (String(e.message).includes('Эта установка уже')) throw e;
    // прочие ошибки не мешают работе бота: сообщим позже в кабинете
  }
  await cloudPing();
  return { linked: true };
}

// Запрос от имени вошедшего пользователя (обратная связь, скриншоты). Без входа — понятная ошибка.
export async function authFetch(path, { method = 'POST', json, raw, type } = {}) {
  const token = await freshToken();
  if (!token) throw new Error('Войдите в аккаунт, чтобы писать разработчику.');
  const headers = { apikey: CLOUD.key, Authorization: `Bearer ${token}` };
  let body;
  if (raw) { body = raw; headers['Content-Type'] = type || 'application/octet-stream'; }
  else if (json !== undefined) { body = JSON.stringify(json); headers['Content-Type'] = 'application/json'; }
  const r = await fetch(`${base()}${path}`, { method, headers, body, signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  let data = null; try { data = t ? JSON.parse(t) : null; } catch { data = { raw: t }; }
  if (!r.ok) throw new Error(translate(String((data && (data.msg || data.message || data.error || data.error_description)) || `ошибка ${r.status}`)));
  return data;
}
export const isSignedIn = async () => !!(await accountInfo());
