import React from 'react';
import { render } from '@testing-library/react-native';
import { request } from '../src/api/client';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { StoreSettingsScreen } from '../src/features/settings/StoreSettingsScreen';
import { storeSettingsFixture } from './fixtures/storeSettings';
const mockTenant = { id: 1, name: 'A', is_owner: true, permissions: [] };
const mockUser = { id: 1, role: 'owner', terms_accepted: true, tenants: [mockTenant] };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, router: { navigate: jest.fn(), back: jest.fn(), canGoBack: () => true } }));
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));

describe('the side menu search opens a settings section', () => {
  beforeEach(() => { jest.clearAllMocks(); jest.mocked(request).mockResolvedValue({ ...storeSettingsFixture }); });
  test('?bolim=schedule opens the report schedule', async () => {
    mockParams = { bolim: 'schedule' };
    const screen = await render(<ThemeProvider><StoreSettingsScreen /></ThemeProvider>);
    expect(await screen.findByLabelText('Kunlik hisobot vaqti')).toBeTruthy();
    expect(screen.queryByLabelText('Chek pastidagi matn')).toBeNull();
  });
  test('an unknown section falls back to the first one', async () => {
    mockParams = { bolim: 'constructor' };
    const screen = await render(<ThemeProvider><StoreSettingsScreen /></ThemeProvider>);
    expect(await screen.findByLabelText('Chek pastidagi matn')).toBeTruthy();
  });
});
