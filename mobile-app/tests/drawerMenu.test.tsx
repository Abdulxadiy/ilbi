import React from 'react';
import { render } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { DrawerContent } from '../src/navigation/DrawerContent';

const mockTenant = { id: 7, name: 'Shop', is_owner: true, permissions: [] };
const mockUser = { id: 3, role: 'owner', terms_accepted: true, first_name: 'Ega', last_name: '', username: 'ega', tenants: [mockTenant] };
const mockCounts = { inbox: 0, outgoing: 0 };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser, activeTenant: mockTenant, logout: jest.fn() }) }));
jest.mock('../src/features/auth/usePermissions', () => ({ usePermissions: () => ({ canOpen: () => true, can: () => true }) }));
jest.mock('../src/navigation/useAppNavigation', () => ({ useAppNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/hooks/useScopedQuery', () => ({
  useScopedQuery: (endpoint: string | null, parse: (value: unknown) => unknown) => ({ data: endpoint ? parse({ count: endpoint.includes('/inbox/') ? mockCounts.inbox : mockCounts.outgoing, results: [] }) : null }),
}));
const drawerProps = { navigation: { closeDrawer: jest.fn() } } as unknown as React.ComponentProps<typeof DrawerContent>;
const show = () => render(<ThemeProvider><DrawerContent {...drawerProps} /></ThemeProvider>);

test('the menu is grouped and has no duplicates of the bottom bar', async () => {
  const screen = await show();
  for (const label of ['SAVDO', 'OMBOR', 'HISOBOT', 'BOSHQARUV', 'Kassa va smena', 'Qarzlar', 'Inventarizatsiya', 'Tarix']) expect(screen.getByText(label)).toBeTruthy();
  for (const label of ['Hujjatlar', 'Savdolar tarixi', 'Yuklab olish', 'Amallar va sinxronlash']) expect(screen.queryByText(label)).toBeNull();
});

test('B2B is listed only for a shop that has B2B documents', async () => {
  mockCounts.inbox = 0; mockCounts.outgoing = 0;
  expect((await show()).queryByText('B2B savdolar')).toBeNull();
  mockCounts.inbox = 1;
  expect((await show()).getByText('B2B savdolar')).toBeTruthy();
  mockCounts.inbox = 0; mockCounts.outgoing = 2;
  expect((await show()).getByText('B2B savdolar')).toBeTruthy();
});

test('"Filialga o‘tkazish" is in the menu for an owner with a second shop', async () => {
  expect((await show()).queryByText('Filialga o‘tkazish')).toBeNull();
  mockUser.tenants = [mockTenant, { id: 8, name: 'Filial', is_owner: true, permissions: [] }];
  try { expect((await show()).getByText('Filialga o‘tkazish')).toBeTruthy(); }
  finally { mockUser.tenants = [mockTenant]; }
});
