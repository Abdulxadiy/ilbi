import React from 'react';
import { act, fireEvent, render, userEvent, waitFor } from '@testing-library/react-native';
import { LoginScreen } from '../src/features/auth/LoginScreen';
import { ThemeProvider } from '../src/theme/ThemeContext';
import * as Linking from 'expo-linking';
import { ApiError } from '../src/api/errors';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetRememberedLoginForTests, saveRememberedLogin, saveRememberedProfile } from '../src/features/auth/rememberedLogin';
const mockCheck = jest.fn(async () => {}), mockSend = jest.fn(async () => {}), mockVerify = jest.fn(async () => {}), mockReset = jest.fn(), mockLogin = jest.fn();
let mockStep = 'telegram', mockDeadline = 0;
const mockRequest = jest.fn();
jest.mock('../src/api/client', () => ({ ...jest.requireActual('../src/api/client'), request: (...args: unknown[]) => mockRequest(...args) }));
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ login: mockLogin, sendOtp: mockSend, verifyOtp: mockVerify, loginStep: mockStep, loginTicket: 'ticket', phoneHint: '+99890***1234', checkTelegram: mockCheck, resetLogin: mockReset, otpResendAt: mockDeadline }) }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => {}) }));
const mockSecure = new Map<string, string>();
jest.mock('../src/api/storage', () => ({ secureStorage: {
  getItem: async (key: string) => mockSecure.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockSecure.set(key, value); },
  removeItem: async (key: string) => { mockSecure.delete(key); },
} }));
describe('Telegram login interface', () => {
  beforeEach(() => { jest.clearAllMocks(); mockRequest.mockReset(); mockLogin.mockReset(); mockStep = 'telegram'; mockDeadline = 0; });
  test('bot onboarding offers the actual bot link and a connection check', async () => {
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Telegram botni ochish'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://t.me/ilbi_bot');
    await fireEvent.press(screen.getByText('Ulanishni tekshirish'));
    expect(mockCheck).toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('123456')).toBeNull();
  });
  test('cooldown disables resend and offers return to credentials', async () => {
    mockStep = 'otp'; mockDeadline = Date.now() + 179000;
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText(/Qayta yuborish:/));
    expect(mockSend).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Login va parolga qaytish'));
    expect(mockReset).toHaveBeenCalledTimes(1);
  });
  test('incomplete code is not submitted', async () => {
    mockStep = 'otp';
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '1234');
    await fireEvent.press(screen.getByText('Tasdiqlash'));
    expect(mockVerify).not.toHaveBeenCalled();
    expect(screen.getByText('Tasdiqlash kodini to‘liq kiriting')).toBeTruthy();
    expect(screen.getByPlaceholderText('123456').props['aria-invalid']).toBe(true);
  });

  test('six digits verify immediately without a confirm press; duplicate events do not resend', async () => {
    mockStep = 'otp';
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '12345');
    expect(mockVerify).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await waitFor(() => expect(mockVerify).toHaveBeenCalledWith('123456'));
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  test('an incorrect six-digit code is red; editing it clears the error and retries automatically', async () => {
    mockStep = 'otp';
    mockVerify.mockRejectedValueOnce(new ApiError('Kod noto‘g‘ri.', 400));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '111111');
    await waitFor(() => expect(screen.getByText('Kod noto‘g‘ri.')).toBeTruthy());
    expect(screen.getByPlaceholderText('123456').props['aria-invalid']).toBe(true);
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '22222');
    expect(screen.queryByText('Kod noto‘g‘ri.')).toBeNull();
    expect(screen.getByPlaceholderText('123456').props['aria-invalid']).toBe(false);
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '222222');
    await waitFor(() => expect(mockVerify).toHaveBeenLastCalledWith('222222'));
    expect(mockVerify).toHaveBeenCalledTimes(2);
  });

  test('a transport failure offers manual retry without marking a valid-looking code invalid', async () => {
    mockStep = 'otp';
    mockVerify.mockRejectedValueOnce(new ApiError('Aloqa uzildi.', 0, null, 0, 'NETWORK'));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await waitFor(() => expect(screen.getByText('Aloqa uzildi.')).toBeTruthy());
    expect(screen.getByPlaceholderText('123456').props['aria-invalid']).toBe(false);
    await fireEvent.press(screen.getByText('Tasdiqlash'));
    expect(mockVerify).toHaveBeenCalledTimes(2);
  });

  test('required credential fields show inline invalid state and clear independently on edit', async () => {
    mockStep = 'credentials';
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Kirish'));
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props['aria-invalid']).toBe(true);
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'seller');
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props['aria-invalid']).toBe(false);
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(true);
  });
  test('credentials screen renders clean full layout without registration and opens password reset', async () => {
    mockStep = 'credentials';
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    expect(screen.queryByText(/Hisob yaratish/i)).toBeNull();
    expect(screen.getByText('Parolni unutdingizmi?')).toBeTruthy();
    expect(screen.getByText('Yordam')).toBeTruthy();
    expect(screen.getByText('Taklif orqali hisobni faollashtirish')).toBeTruthy();
    // Open password reset sheet
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    expect(screen.getByText('Parolni tiklash')).toBeTruthy();
    expect(screen.getByText('Havola so‘rash')).toBeTruthy();
    expect(screen.getByText('Kodni kiritish')).toBeTruthy();
    expect(screen.getByText('Eski parol')).toBeTruthy();
  });

  test('recovery sends the backend login field and surfaces email delivery errors', async () => {
    mockStep = 'credentials';
    mockRequest.mockRejectedValueOnce(new Error('Yangi havola so‘rashdan oldin 60 soniya kuting.'));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await fireEvent.changeText(screen.getByLabelText('Login, telefon yoki email'), ' seller@example.com ');
    await fireEvent.press(screen.getByText('Tiklash havolasini yuborish'));
    expect(mockRequest).toHaveBeenCalledWith('/auth/password-reset/request/', { method: 'POST', body: { login: 'seller@example.com' } });
    await waitFor(() => expect(screen.getByText('Yangi havola so‘rashdan oldin 60 soniya kuting.')).toBeTruthy());
  });

  test('account without email moves to old-password recovery with its identifier', async () => {
    mockStep = 'credentials';
    mockRequest.mockResolvedValueOnce({ has_email: false, detail: 'Hisobga email biriktirilmagan.' });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await fireEvent.changeText(screen.getByLabelText('Login, telefon yoki email'), 'seller');
    await fireEvent.press(screen.getByText('Tiklash havolasini yuborish'));
    await waitFor(() => expect(screen.getByLabelText('Eski parol')).toBeTruthy());
    expect(screen.getByLabelText('Login yoki telefon').props.value).toBe('seller');
    expect(screen.getByText('Hisobga email biriktirilmagan.')).toBeTruthy();
  });

  test('token recovery rejects short passwords and submits the full valid payload', async () => {
    mockStep = 'credentials';
    mockRequest.mockResolvedValueOnce({ detail: 'Parol saqlandi.', username: 'seller' });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await fireEvent.press(screen.getByText('Kodni kiritish'));
    await fireEvent.changeText(screen.getByLabelText('Tiklash kodi / token'), ' test-token ');
    await fireEvent.changeText(screen.getByLabelText('Yangi parol'), 'short');
    await fireEvent.press(screen.getByText('Yangi parolni saqlash'));
    expect(mockRequest).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Yangi parol'), 'new-password');
    await fireEvent.press(screen.getByText('Yangi parolni saqlash'));
    expect(mockRequest).toHaveBeenCalledWith('/auth/password-reset/confirm/', { method: 'POST', body: { token: 'test-token', new_password: 'new-password' } });
    await waitFor(() => expect(screen.getByText('Parol saqlandi.')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Parolni tiklashni yopish'));
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props.value).toBe('seller');
  });

  test('old-password recovery submits all fields and does not show success on rejection', async () => {
    mockStep = 'credentials';
    mockRequest.mockRejectedValueOnce(new Error('Eski parol noto‘g‘ri.'));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await fireEvent.press(screen.getByText('Eski parol'));
    await fireEvent.changeText(screen.getByLabelText('Login yoki telefon'), ' seller ');
    await fireEvent.changeText(screen.getByLabelText('Eski parol'), 'old-password');
    await fireEvent.changeText(screen.getByLabelText('Yangi parol'), 'new-password');
    await fireEvent.press(screen.getByText('Parolni almashtirish'));
    expect(mockRequest).toHaveBeenCalledWith('/auth/password-reset/change-with-old/', { method: 'POST', body: { login: 'seller', old_password: 'old-password', new_password: 'new-password' } });
    await waitFor(() => expect(screen.getByText('Eski parol noto‘g‘ri.')).toBeTruthy());
    expect(screen.queryByText('Parol muvaffaqiyatli almashtirildi!')).toBeNull();
  });

  test('old-password recovery asks for the Telegram code and reports no change until it is accepted', async () => {
    mockStep = 'credentials';
    mockRequest
      .mockRejectedValueOnce(new ApiError('Kod yuborildi', 428, { error: 'otp_required', detail: 'Kod yuborildi', phone_hint: '+998 ** *** ** 41' }))
      .mockRejectedValueOnce(new ApiError('Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan.', 400, { error: 'invalid_otp', detail: 'Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan.' }))
      .mockResolvedValueOnce({ detail: 'Parolingiz muvaffaqiyatli yangilandi!' });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await fireEvent.press(screen.getByText('Eski parol'));
    await fireEvent.changeText(screen.getByLabelText('Login yoki telefon'), 'seller');
    await fireEvent.changeText(screen.getByLabelText('Eski parol'), 'old-password');
    await fireEvent.changeText(screen.getByLabelText('Yangi parol'), 'new-password');
    expect(screen.queryByLabelText('Telegram tasdiqlash kodi')).toBeNull();
    await fireEvent.press(screen.getByText('Parolni almashtirish'));
    await waitFor(() => expect(screen.getByLabelText('Telegram tasdiqlash kodi')).toBeTruthy());
    expect(screen.getByText(/\+998 \*\* \*\*\* \*\* 41/)).toBeTruthy();
    expect(screen.queryByText('Kod yuborildi')).toBeNull();
    expect(screen.queryByText(/muvaffaqiyatli/)).toBeNull();

    const body = { login: 'seller', old_password: 'old-password', new_password: 'new-password' };
    await fireEvent.changeText(screen.getByLabelText('Telegram tasdiqlash kodi'), '12');
    await fireEvent.press(screen.getByText('Kodni tasdiqlash va almashtirish'));
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Telegramga yuborilgan 6 xonali kodni kiriting.')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Telegram tasdiqlash kodi'), '000000');
    await fireEvent.press(screen.getByText('Kodni tasdiqlash va almashtirish'));
    expect(mockRequest).toHaveBeenLastCalledWith('/auth/password-reset/change-with-old/', { method: 'POST', body: { ...body, verification_code: '000000' } });
    await waitFor(() => expect(screen.getAllByText('Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan.').length).toBeGreaterThan(0));
    expect(screen.queryByText(/muvaffaqiyatli/)).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Telegram tasdiqlash kodi'), '12a34b56');
    expect(screen.getByLabelText('Telegram tasdiqlash kodi').props.value).toBe('123456');
    await fireEvent.press(screen.getByText('Kodni tasdiqlash va almashtirish'));
    expect(mockRequest).toHaveBeenLastCalledWith('/auth/password-reset/change-with-old/', { method: 'POST', body: { ...body, verification_code: '123456' } });
    await waitFor(() => expect(screen.getByText('Parolingiz muvaffaqiyatli yangilandi!')).toBeTruthy());
  });

  test('closing recovery discards secrets and ignores a late response after reopening', async () => {
    mockStep = 'credentials';
    let resolveRequest!: (value: unknown) => void;
    mockRequest.mockImplementationOnce(() => new Promise(resolve => { resolveRequest = resolve; }));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await fireEvent.press(screen.getByText('Kodni kiritish'));
    await fireEvent.changeText(screen.getByLabelText('Tiklash kodi / token'), 'test-token');
    await fireEvent.changeText(screen.getByLabelText('Yangi parol'), 'new-password');
    // A native press returns while its network request remains in flight.
    await userEvent.press(screen.getByRole('button', { name: 'Yangi parolni saqlash' }));
    await fireEvent.press(screen.getByLabelText('Parolni tiklashni yopish'));
    await fireEvent.press(screen.getByText('Parolni unutdingizmi?'));
    await act(async () => { resolveRequest({ detail: 'Late success', username: 'stale-user' }); });
    expect(screen.queryByText('Late success')).toBeNull();
    await fireEvent.press(screen.getByText('Kodni kiritish'));
    expect(screen.getByLabelText('Tiklash kodi / token').props.value).toBe('');
    expect(screen.getByLabelText('Yangi parol').props.value).toBe('');
  });

  test('a wrong login or password is recognised by its code, whatever the server says in words', async () => {
    mockStep = 'credentials';
    mockLogin.mockRejectedValueOnce(new ApiError('Kirish ma’lumotlari mos kelmadi.', 401, { detail: 'Kirish ma’lumotlari mos kelmadi.', code: 'invalid_credentials', error: 'invalid_credentials' }));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'synthetic-login-test');
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByText('Kirish'));
    await waitFor(() => expect(screen.getByText('Login yoki parol noto‘g‘ri')).toBeTruthy());
    expect(screen.getAllByText('Login yoki parol noto‘g‘ri')).toHaveLength(1);
    expect(screen.queryByText('Kirish ma’lumotlari mos kelmadi.')).toBeNull();
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props['aria-invalid']).toBe(false);
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(true);
  });
  test('a sign-in failure without that code keeps its own message instead of blaming the password', async () => {
    mockStep = 'credentials';
    mockLogin.mockRejectedValueOnce(new ApiError('Sessiya muddati tugadi. Qayta kiring.', 401));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'synthetic-login-test');
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByText('Kirish'));
    expect(await screen.findByText('Sessiya muddati tugadi. Qayta kiring.')).toBeTruthy();
    expect(screen.queryByText('Login yoki parol noto‘g‘ri')).toBeNull();
  });
  // The server that is live today predates the code and answers with this English sentence.
  test('incorrect credentials display a single error message under the password field', async () => {
    mockStep = 'credentials';
    mockLogin.mockRejectedValueOnce(Object.assign(new Error('Username or password incorrect!'), { status: 401 }));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'synthetic-login-test');
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByText('Kirish'));
    await waitFor(() => expect(screen.getByText('Login yoki parol noto‘g‘ri')).toBeTruthy());
    expect(screen.getAllByText('Login yoki parol noto‘g‘ri')).toHaveLength(1);
    expect(screen.queryByText('Username or password incorrect!')).toBeNull();
    expect(screen.queryByText('Login yoki parolni tekshiring.')).toBeNull();
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props['aria-invalid']).toBe(false);
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(true);
  });
  test('server validation still marks the actual username field instead of replacing it with a password error', async () => {
    mockStep = 'credentials';
    mockLogin.mockRejectedValueOnce(new ApiError('Belgilangan maydonni tekshiring.', 400, { username: ['Login formati noto‘g‘ri.'] }));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'synthetic-login-test');
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByText('Kirish'));
    expect(await screen.findByText('Login formati noto‘g‘ri.')).toBeTruthy();
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props['aria-invalid']).toBe(true);
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(false);
    expect(screen.queryByText('Belgilangan maydonni tekshiring.')).toBeNull();
  });
});
describe('"Meni eslab qol" on the sign-in screen', () => {
  beforeEach(async () => { jest.clearAllMocks(); mockLogin.mockReset(); mockStep = 'credentials'; mockSecure.clear(); await AsyncStorage.clear(); forgetRememberedLoginForTests(); });
  // Each test opens the screen as on a fresh start, with nothing read yet.
  const remembered = async (login: string, profile?: { name: string; shop: string }) => {
    await saveRememberedLogin(true, login);
    if (profile) await saveRememberedProfile(login, profile.name, profile.shop);
    forgetRememberedLoginForTests();
  };
  test('a remembered login opens with a greeting and only the password; another account gets the full form and its box', async () => {
    await remembered('kassir');
    mockLogin.mockResolvedValue({ otpRequired: false });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    expect(await screen.findByText('Salom, kassir!')).toBeTruthy();
    expect(screen.queryByLabelText('Foydalanuvchi nomi yoki telefon')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Meni eslab qol' })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByRole('button', { name: 'Kirish' }));
    expect(mockLogin).toHaveBeenCalledWith('kassir', 'Synthetic-Test-Password-Only!', true);

    await fireEvent.press(screen.getByText('Boshqa hisobga kirish'));
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props.value).toBe('');
    expect(screen.getByLabelText('Parol').props.value).toBe('');
    const box = screen.getByRole('checkbox', { name: 'Meni eslab qol' });
    expect(box.props.accessibilityState.checked).toBe(true);
    await fireEvent.press(box);
    expect(screen.getByRole('checkbox', { name: 'Meni eslab qol' }).props.accessibilityState.checked).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'sotuvchi');
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByText('Kirish'));
    expect(mockLogin).toHaveBeenLastCalledWith('sotuvchi', 'Synthetic-Test-Password-Only!', false);

    // The remembered account is one press away.
    await fireEvent.press(screen.getByText('kassir sifatida kirish'));
    expect(screen.getByText('Salom, kassir!')).toBeTruthy();
    expect(screen.getByLabelText('Parol').props.value).toBe('');
    // The password is never put anywhere on the phone by this screen.
    expect([...mockSecure.values(), ...(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())).map(([, value]) => value)].join(' ')).not.toContain('Synthetic-Test-Password-Only!');
  });
  test('the first name and shop kept with the login greet the person', async () => {
    await remembered('+998901234567', { name: 'Malika', shop: 'Asosiy do‘kon' });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    expect(await screen.findByText('Salom, Malika!')).toBeTruthy();
    expect(screen.getByText('+998901234567 · Asosiy do‘kon')).toBeTruthy();
  });
  test('a wrong password on the greeting view is shown under the password', async () => {
    await remembered('kassir');
    mockLogin.mockRejectedValueOnce(new ApiError('Kirish ma’lumotlari mos kelmadi.', 401, { code: 'invalid_credentials' }));
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await screen.findByText('Salom, kassir!');
    await fireEvent.press(screen.getByRole('button', { name: 'Kirish' }));
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByRole('button', { name: 'Kirish' }));
    await waitFor(() => expect(screen.getByText('Login yoki parol noto‘g‘ri')).toBeTruthy());
    expect(screen.getByLabelText('Parol').props['aria-invalid']).toBe(true);
  });
  test('a phone where it was turned off keeps it off and fills in nothing', async () => {
    await saveRememberedLogin(false, 'kassir');
    forgetRememberedLoginForTests();
    mockLogin.mockResolvedValue({ otpRequired: false });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Meni eslab qol' }).props.accessibilityState.checked).toBe(false));
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props.value).toBe('');
    expect(screen.queryByText('Boshqa hisobga kirish')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'sotuvchi');
    await fireEvent.changeText(screen.getByLabelText('Parol'), 'Synthetic-Test-Password-Only!');
    await fireEvent.press(screen.getByText('Kirish'));
    expect(mockLogin).toHaveBeenCalledWith('sotuvchi', 'Synthetic-Test-Password-Only!', false);
  });
  test('a name the person started typing is not replaced by the remembered one', async () => {
    let release!: () => void;
    await remembered('kassir');
    const gate = new Promise<void>(resolve => { release = resolve; });
    const storage: { getItem: (key: string) => Promise<string | null> } = jest.requireMock('../src/api/storage').secureStorage;
    const original = storage.getItem;
    jest.spyOn(storage, 'getItem').mockImplementationOnce(async (key: string) => { await gate; return original(key); });
    const screen = await render(<ThemeProvider><LoginScreen /></ThemeProvider>);
    await fireEvent.changeText(screen.getByLabelText('Foydalanuvchi nomi yoki telefon'), 'boshqa');
    await act(async () => { release(); await gate; });
    expect(screen.getByLabelText('Foydalanuvchi nomi yoki telefon').props.value).toBe('boshqa');
    expect(screen.queryByText('Salom, kassir!')).toBeNull();
    // The remembered account is still offered.
    await waitFor(() => expect(screen.getByText('kassir sifatida kirish')).toBeTruthy());
  });
});
