import { localStore } from './brandStorage.js';

const preference = kind => kind === 'offline' ? 'ilbi_remember_offline_me' : 'ilbi_remember_me';
const loginKey = kind => kind === 'offline' ? 'ilbi_remember_offline_login' : 'ilbi_remember_login';
// Earlier builds kept a Base64 copy of the password here. Browser storage is
// readable by any script on the page, so the value is only ever deleted now.
const retiredPasswordKey = kind => kind === 'offline' ? 'ilbi_remember_offline_pass_vault' : 'ilbi_remember_pass_vault';

export function remembersLogin(kind = 'online') { return localStore.getItem(preference(kind)) !== 'false'; }

/**
 * A password is returned only from a store the operating system or the
 * browser protects: the desktop bridge or the browser password manager.
 * Everywhere else only the login name is remembered.
 */
export async function readRememberedLogin(kind = 'online', signal) {
  localStore.removeItem(retiredPasswordKey(kind));
  if (!remembersLogin(kind)) return null;
  if (window.ilbiDesktop) return window.ilbiDesktop.getSavedLogin ? window.ilbiDesktop.getSavedLogin(kind) : null;

  if (kind === 'online' && window.PasswordCredential && navigator.credentials?.get) {
    try {
      const value = await navigator.credentials.get({ password: true, mediation: 'silent', ...(signal ? { signal } : {}) });
      if (value?.type === 'password') {
        return { username: value.id, password: value.password };
      }
    } catch { /* The password manager is unavailable; only the login name is known. */ }
  }

  const savedUser = localStore.getItem(loginKey(kind));
  return savedUser ? { username: savedUser, password: '' } : null;
}

export async function rememberLogin(kind, username, password) {
  localStore.setItem(preference(kind), 'true');
  localStore.removeItem(retiredPasswordKey(kind));
  if (username) localStore.setItem(loginKey(kind), username.trim());

  if (window.ilbiDesktop) {
    if (!window.ilbiDesktop.saveLogin) throw Error('Login va parolni eslab qolish uchun ILBI ilovasini yangilang.');
    await window.ilbiDesktop.saveLogin(kind, { username: username.trim(), password });
  } else if (kind === 'online' && password && window.PasswordCredential && navigator.credentials?.store) {
    try {
      await navigator.credentials.store(new window.PasswordCredential({ id: username.trim(), password }));
    } catch { /* Declined or unsupported: the password is simply not remembered. */ }
  }
}

export async function forgetRememberedLogin(kind = 'online') {
  localStore.setItem(preference(kind), 'false');
  localStore.removeItem(loginKey(kind));
  localStore.removeItem(retiredPasswordKey(kind));
  if (window.ilbiDesktop?.forgetLogin) await window.ilbiDesktop.forgetLogin(kind);
  else if (!window.ilbiDesktop && kind === 'online') await navigator.credentials?.preventSilentAccess?.();
}
