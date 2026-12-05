import AsyncStorage from '@react-native-async-storage/async-storage';
import { readRememberedLogin, saveRememberedLogin } from '../src/features/auth/rememberedLogin';
const mockSecure = new Map<string, string>();
jest.mock('../src/api/storage', () => ({ secureStorage: {
  getItem: async (key: string) => mockSecure.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockSecure.set(key, value); },
  removeItem: async (key: string) => { mockSecure.delete(key); },
} }));
describe('"Meni eslab qol" on the phone', () => {
  beforeEach(async () => { mockSecure.clear(); await AsyncStorage.clear(); });
  test('a new phone has the box on and no name yet', async () => {
    expect(await readRememberedLogin()).toEqual({ remember: true, username: '' });
  });
  test('the login name goes only to the protected store, and only the choice to plain storage', async () => {
    await saveRememberedLogin(true, '  kassir  ');
    expect(await readRememberedLogin()).toEqual({ remember: true, username: 'kassir' });
    expect([...mockSecure.values()]).toEqual(['kassir']);
    const plain = await AsyncStorage.multiGet(await AsyncStorage.getAllKeys());
    expect(plain).toEqual([['ilbi_remember_me', '1']]);
  });
  test('turning it off forgets the name and stays off', async () => {
    await saveRememberedLogin(true, 'kassir');
    await saveRememberedLogin(false, 'kassir');
    expect(mockSecure.size).toBe(0);
    expect(await readRememberedLogin()).toEqual({ remember: false, username: '' });
  });
  test('a broken protected store still lets the person sign in by typing', async () => {
    await AsyncStorage.setItem('ilbi_remember_me', '1');
    const storage: { getItem: (key: string) => Promise<string | null> } = jest.requireMock('../src/api/storage').secureStorage;
    const spy = jest.spyOn(storage, 'getItem').mockRejectedValueOnce(new Error('Keystore unavailable'));
    expect(await readRememberedLogin()).toEqual({ remember: true, username: '' });
    spy.mockRestore();
  });
});
