import AsyncStorage from '@react-native-async-storage/async-storage';
import { secureStorage } from '../../api/storage';

// "Meni eslab qol" keeps the login name and the session on this phone, never the
// password: a saved session works only here, ends when the password changes or the
// owner ends it, and still asks for the Telegram code once a day.
const preferenceKey = 'ilbi_remember_me';
const loginKey = 'ilbi_remembered_login';

export type RememberedLogin = { remember: boolean; username: string };

export async function readRememberedLogin(): Promise<RememberedLogin> {
  const remember = (await AsyncStorage.getItem(preferenceKey).catch(() => null)) !== '0';
  if (!remember) return { remember, username: '' };
  const username = await secureStorage.getItem(loginKey).catch(() => null);
  return { remember, username: typeof username === 'string' ? username : '' };
}

export async function saveRememberedLogin(remember: boolean, username: string) {
  await AsyncStorage.setItem(preferenceKey, remember ? '1' : '0');
  if (remember && username.trim()) await secureStorage.setItem(loginKey, username.trim());
  else await secureStorage.removeItem(loginKey);
}
