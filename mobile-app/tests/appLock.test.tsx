import React, { useState } from 'react';
import { AppState, AppStateStatus, BackHandler, Text, TouchableOpacity } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { AppLockGate } from '../src/features/auth/AppLock';
import { forgetActivityForTests, IDLE_LOCK_MS, markActive } from '../src/features/auth/appActivity';

let mockUser: { id: number; first_name?: string } | null = { id: 7 };
let mockTenant: { name: string } | null = null;
const mockLogout = jest.fn(async () => {});
const mockAuthenticate = jest.fn();
let mockLevel = 3;
let mockTypes: number[] = [1];
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser, activeTenant: mockTenant, logout: mockLogout }) }));
jest.mock('../src/dev/preview', () => ({ isDesignPreview: false }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
  getEnrolledLevelAsync: async () => mockLevel,
  supportedAuthenticationTypesAsync: async () => mockTypes,
  authenticateAsync: (...args: unknown[]) => mockAuthenticate(...args),
}));

const start = new Date('2026-12-05T05:00:00Z').getTime();
const lockTitle = 'Ilova qulflangan';
let notify: (state: AppStateStatus) => void;
let backPress: Parameters<typeof BackHandler.addEventListener>[1] | undefined;

function Sale() {
  const [count, setCount] = useState(0);
  return <TouchableOpacity accessibilityRole="button" onPress={() => setCount(value => value + 1)}><Text>Savatda {count} ta</Text></TouchableOpacity>;
}
const show = () => render(<ThemeProvider><AppLockGate><Sale /></AppLockGate></ThemeProvider>);
const away = async (ms: number) => {
  await act(async () => { notify('background'); });
  jest.setSystemTime(Date.now() + ms);
  await act(async () => { notify('active'); });
};
const pending = () => {
  let answer!: (value: unknown) => void;
  mockAuthenticate.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  return (value: unknown) => answer(value);
};

describe('Locking the phone app after two unused hours', () => {
  beforeEach(async () => {
    jest.useFakeTimers({ now: start });
    jest.clearAllMocks();
    mockUser = { id: 7 }; mockTenant = null; mockLevel = 3; mockTypes = [1]; backPress = undefined;
    mockAuthenticate.mockResolvedValue({ success: false, error: 'user_cancel' });
    await AsyncStorage.clear();
    forgetActivityForTests();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => { notify = callback; return { remove: jest.fn() }; });
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => { backPress = handler; return { remove: () => { backPress = undefined; } }; });
  });
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  test('two hours away lock the app; the fingerprint opens it again with the sale where it was', async () => {
    markActive({ save: true });
    const screen = await show();
    await fireEvent.press(await screen.findByText('Savatda 0 ta'));
    const approve = pending();
    await away(IDLE_LOCK_MS + 60_000);
    expect(await screen.findByText(lockTitle)).toBeTruthy();
    // The sale is kept under the lock but cannot be read or pressed.
    expect(screen.queryByText('Savatda 1 ta')).toBeNull();
    expect(screen.getByText('Savatda 1 ta', { includeHiddenElements: true })).toBeTruthy();
    expect(backPress?.({} as never)).toBe(true);
    await waitFor(() => expect(mockAuthenticate).toHaveBeenCalledTimes(1));
    // Only a strong biometric, and not the phone's PIN, opens it.
    expect(mockAuthenticate).toHaveBeenCalledWith(expect.objectContaining({ disableDeviceFallback: true, biometricsSecurityLevel: 'strong', fallbackLabel: '' }));
    await act(async () => { approve({ success: true }); });
    await waitFor(() => expect(screen.queryByText(lockTitle)).toBeNull());
    expect(screen.getByText('Savatda 1 ta')).toBeTruthy();
    expect(backPress).toBeUndefined();
  });

  test('shorter breaks and recent touches keep the app open', async () => {
    markActive({ save: true });
    const screen = await show();
    await screen.findByText('Savatda 0 ta');
    await away(IDLE_LOCK_MS - 60_000);
    expect(screen.queryByText(lockTitle)).toBeNull();
    // A touch counts as use, so the next break is measured from it.
    await act(async () => { await fireEvent(screen.getByText('Savatda 0 ta'), 'startShouldSetResponderCapture'); });
    await away(IDLE_LOCK_MS - 60_000);
    expect(screen.queryByText(lockTitle)).toBeNull();
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  test('left open on the counter without a touch, it locks by itself', async () => {
    markActive({ save: true });
    const screen = await show();
    await screen.findByText('Savatda 0 ta');
    await act(async () => { jest.advanceTimersByTime(IDLE_LOCK_MS - 120_000); });
    expect(screen.queryByText(lockTitle)).toBeNull();
    await act(async () => { jest.advanceTimersByTime(3 * 60_000); });
    expect(await screen.findByText(lockTitle)).toBeTruthy();
  });

  test('a touch that arrives after two idle hours locks instead of reaching the screen', async () => {
    markActive({ save: true });
    const screen = await show();
    const sale = await screen.findByText('Savatda 0 ta');
    jest.setSystemTime(start + IDLE_LOCK_MS + 1000);
    let taken: unknown;
    await act(async () => { taken = await fireEvent(sale, 'startShouldSetResponderCapture'); });
    expect(taken).toBe(true);
    expect(await screen.findByText(lockTitle)).toBeTruthy();
  });

  test('opening the app after it was closed for two hours shows the lock, not the app', async () => {
    await AsyncStorage.setItem('ilbi_last_activity', String(start - IDLE_LOCK_MS - 1000));
    const screen = await show();
    expect(await screen.findByText(lockTitle)).toBeTruthy();
    expect(screen.queryByText('Savatda 0 ta')).toBeNull();
  });

  test('the first start after this update opens and begins counting from now', async () => {
    const screen = await show();
    expect(await screen.findByText('Savatda 0 ta')).toBeTruthy();
    await waitFor(async () => expect(await AsyncStorage.getItem('ilbi_last_activity')).toBe(String(start)));
  });

  test('a phone clock turned back counts as unused too long', async () => {
    markActive({ save: true });
    const screen = await show();
    await screen.findByText('Savatda 0 ta');
    await away(-30 * 60_000);
    expect(await screen.findByText(lockTitle)).toBeTruthy();
  });

  test('a cancelled check waits for a press; too many tries point to the password; the password signs in again', async () => {
    await AsyncStorage.setItem('ilbi_last_activity', String(start - IDLE_LOCK_MS - 1000));
    const screen = await show();
    const open = await screen.findByText('Barmoq izi bilan ochish');
    await waitFor(() => expect(mockAuthenticate).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
    mockAuthenticate.mockResolvedValueOnce({ success: false, error: 'lockout' });
    await fireEvent.press(open);
    expect(await screen.findByText(/Urinishlar ko‘p bo‘ldi/)).toBeTruthy();
    expect(screen.getByText(lockTitle)).toBeTruthy();
    await fireEvent.press(screen.getByText('Parol bilan qayta kirish'));
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  test('a phone without a strong fingerprint or face check is opened only with the password', async () => {
    mockLevel = 2;
    await AsyncStorage.setItem('ilbi_last_activity', String(start - IDLE_LOCK_MS - 1000));
    const screen = await show();
    expect(await screen.findByText('Davom etish uchun parol bilan qayta kiring.', { exact: false })).toBeTruthy();
    expect(screen.queryByText('Barmoq izi bilan ochish')).toBeNull();
    expect(screen.getByText('Parol bilan qayta kirish')).toBeTruthy();
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  test('the lock greets the person by name and shop', async () => {
    mockUser = { id: 7, first_name: 'Malika' }; mockTenant = { name: 'Asosiy do‘kon' };
    await AsyncStorage.setItem('ilbi_last_activity', String(start - IDLE_LOCK_MS - 1000));
    const screen = await show();
    expect(await screen.findByText('Salom, Malika!')).toBeTruthy();
    expect(screen.getByText('Asosiy do‘kon')).toBeTruthy();
    expect(screen.getByText(lockTitle)).toBeTruthy();
  });

  test('a face check is named as such', async () => {
    mockTypes = [2];
    await AsyncStorage.setItem('ilbi_last_activity', String(start - IDLE_LOCK_MS - 1000));
    const screen = await show();
    expect(await screen.findByText('Yuz orqali ochish')).toBeTruthy();
  });

  test('signed out, nothing is locked', async () => {
    mockUser = null;
    await AsyncStorage.setItem('ilbi_last_activity', String(start - IDLE_LOCK_MS - 1000));
    const screen = await show();
    expect(await screen.findByText('Savatda 0 ta')).toBeTruthy();
    expect(screen.queryByText(lockTitle)).toBeNull();
  });
});
