import AsyncStorage from '@react-native-async-storage/async-storage';
import { secureStorage } from '../../api/storage';

// "Meni eslab qol" keeps the login name and the session on this phone, never the
// password: a saved session works only here, ends when the password changes or the
// owner ends it, and still asks for the Telegram code once a day.
// With it the sign-in screen greets the person by name (first name and shop, kept
// with the login name after a successful sign-in) and asks only for the password.
const preferenceKey = 'ilbi_remember_me';
const loginKey = 'ilbi_remembered_login';
const profileKey = 'ilbi_remembered_profile';

export type RememberedLogin = { remember: boolean; username: string; name: string; shop: string };
type SavedProfile = { login: string; name: string; shop: string };

// The last value read or written, so the sign-in screen can open already knowing it.
let known: RememberedLogin | null = null;

const clean = (value: unknown, limit: number) => (typeof value === 'string' ? value.trim().slice(0, limit) : '');

function parseProfile(value: unknown): SavedProfile | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const data = JSON.parse(value);
    const login = clean(data?.login, 150);
    return login ? { login, name: clean(data?.name, 60), shop: clean(data?.shop, 80) } : null;
  } catch {
    return null;
  }
}

/** What this run already knows, without waiting for the phone's store. */
export const peekRememberedLogin = (): RememberedLogin | null => known;

export function forgetRememberedLoginForTests() {
  known = null;
}

export async function readRememberedLogin(): Promise<RememberedLogin> {
  const remember = (await AsyncStorage.getItem(preferenceKey).catch(() => null)) !== '0';
  if (!remember) return (known = { remember, username: '', name: '', shop: '' });
  const stored = await secureStorage.getItem(loginKey).catch(() => null);
  const username = typeof stored === 'string' ? stored : '';
  const profile = username ? parseProfile(await secureStorage.getItem(profileKey).catch(() => null)) : null;
  const own = profile?.login === username ? profile : null;
  return (known = { remember, username, name: own?.name || '', shop: own?.shop || '' });
}

export async function saveRememberedLogin(remember: boolean, username: string) {
  const login = username.trim();
  await AsyncStorage.setItem(preferenceKey, remember ? '1' : '0');
  if (remember && login) {
    await secureStorage.setItem(loginKey, login);
    // A name and shop saved for another login do not belong to this one.
    const profile = parseProfile(await secureStorage.getItem(profileKey).catch(() => null));
    const own = profile?.login === login ? profile : null;
    if (profile && !own) await secureStorage.removeItem(profileKey);
    known = { remember, username: login, name: own?.name || '', shop: own?.shop || '' };
  } else {
    await secureStorage.removeItem(loginKey);
    await secureStorage.removeItem(profileKey);
    known = { remember, username: '', name: '', shop: '' };
  }
}

/** After a successful sign-in: the first name and shop shown when this login comes back. */
export async function saveRememberedProfile(username: string, name: string, shop: string) {
  const current = await readRememberedLogin();
  const login = username.trim();
  if (!current.remember || !login || current.username !== login) return;
  const profile: SavedProfile = { login, name: clean(name, 60), shop: clean(shop, 80) };
  await secureStorage.setItem(profileKey, JSON.stringify(profile));
  known = { ...current, name: profile.name, shop: profile.shop };
}
