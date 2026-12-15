import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetRememberedLoginForTests, peekRememberedLogin, readRememberedLogin, saveRememberedLogin, saveRememberedProfile } from '../src/features/auth/rememberedLogin';
const mockSecure = new Map<string, string>();
jest.mock('../src/api/storage', () => ({ secureStorage: {
  getItem: async (key: string) => mockSecure.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockSecure.set(key, value); },
  removeItem: async (key: string) => { mockSecure.delete(key); },
} }));
describe('"Meni eslab qol" on the phone', () => {
  beforeEach(async () => { mockSecure.clear(); await AsyncStorage.clear(); forgetRememberedLoginForTests(); });
  const none = { name: '', shop: '' };
  test('a new phone has the box on and no name yet', async () => {
    expect(await readRememberedLogin()).toEqual({ remember: true, username: '', ...none });
  });
  test('the login name goes only to the protected store, and only the choice to plain storage', async () => {
    await saveRememberedLogin(true, '  kassir  ');
    expect(await readRememberedLogin()).toEqual({ remember: true, username: 'kassir', ...none });
    expect([...mockSecure.values()]).toEqual(['kassir']);
    const plain = await AsyncStorage.multiGet(await AsyncStorage.getAllKeys());
    expect(plain).toEqual([['ilbi_remember_me', '1']]);
  });
  test('turning it off forgets the name and stays off', async () => {
    await saveRememberedLogin(true, 'kassir');
    await saveRememberedLogin(false, 'kassir');
    expect(mockSecure.size).toBe(0);
    expect(await readRememberedLogin()).toEqual({ remember: false, username: '', ...none });
  });
  test('a broken protected store still lets the person sign in by typing', async () => {
    await AsyncStorage.setItem('ilbi_remember_me', '1');
    const storage: { getItem: (key: string) => Promise<string | null> } = jest.requireMock('../src/api/storage').secureStorage;
    const spy = jest.spyOn(storage, 'getItem').mockRejectedValueOnce(new Error('Keystore unavailable'));
    expect(await readRememberedLogin()).toEqual({ remember: true, username: '', ...none });
    spy.mockRestore();
  });
  test('the first name and shop are kept beside the login after a sign-in, and go with it', async () => {
    await saveRememberedLogin(true, 'kassir');
    await saveRememberedProfile('kassir', '  Malika ', 'Asosiy do‘kon');
    forgetRememberedLoginForTests();
    expect(peekRememberedLogin()).toBeNull();
    expect(await readRememberedLogin()).toEqual({ remember: true, username: 'kassir', name: 'Malika', shop: 'Asosiy do‘kon' });
    expect(peekRememberedLogin()).toEqual({ remember: true, username: 'kassir', name: 'Malika', shop: 'Asosiy do‘kon' });
    // Nothing of it reaches plain storage.
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toContain('Malika');
    // Another login does not inherit them.
    await saveRememberedLogin(true, 'sotuvchi');
    expect(await readRememberedLogin()).toEqual({ remember: true, username: 'sotuvchi', ...none });
    expect([...mockSecure.values()]).toEqual(['sotuvchi']);
  });
  test('a name is not kept for a login that is not the remembered one, or with the box off', async () => {
    await saveRememberedLogin(true, 'kassir');
    await saveRememberedProfile('boshqa', 'Begona', 'Do‘kon');
    expect(await readRememberedLogin()).toEqual({ remember: true, username: 'kassir', ...none });
    await saveRememberedLogin(false, 'kassir');
    await saveRememberedProfile('kassir', 'Malika', 'Do‘kon');
    expect(mockSecure.size).toBe(0);
  });
  test('turning it off forgets the name and shop too', async () => {
    await saveRememberedLogin(true, 'kassir');
    await saveRememberedProfile('kassir', 'Malika', 'Do‘kon');
    await saveRememberedLogin(false, 'kassir');
    expect(mockSecure.size).toBe(0);
    expect(await readRememberedLogin()).toEqual({ remember: false, username: '', ...none });
  });
});
