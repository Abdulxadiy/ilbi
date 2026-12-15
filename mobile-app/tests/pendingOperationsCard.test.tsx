import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { PendingOperationsCard } from '../src/features/sync/PendingOperationsCard';
import { listFinancialIntents } from '../src/api/financialIdentity';
import { outboxManager } from '../src/features/sync/outbox';

const mockTenant = { id: 7, name: 'Shop', is_owner: true, permissions: [] };
const mockUser = { id: 3, role: 'owner', terms_accepted: true, tenants: [mockTenant] };
const mockNavigate = jest.fn();
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser, activeTenant: mockTenant }) }));
jest.mock('../src/navigation/useAppNavigation', () => ({ useAppNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../src/api/financialIdentity', () => ({ listFinancialIntents: jest.fn() }));
jest.mock('../src/features/sync/outbox', () => ({ outboxManager: { getQueue: jest.fn() } }));
const show = () => render(<ThemeProvider><PendingOperationsCard /></ThemeProvider>);

beforeEach(() => { jest.clearAllMocks(); jest.mocked(outboxManager.getQueue).mockResolvedValue([]); });

test('nothing is shown while every operation has its result', async () => {
  jest.mocked(listFinancialIntents).mockResolvedValue([]);
  const screen = await show();
  expect(listFinancialIntents).toHaveBeenCalledWith(3, 7);
  expect(screen.queryByText(/tekshirilmagan/)).toBeNull();
});

test('an operation without a server answer is counted and opens the journal', async () => {
  jest.mocked(listFinancialIntents).mockResolvedValue([{ key: 'k1' }] as never);
  jest.mocked(outboxManager.getQueue).mockResolvedValue([{ status: 'pending' }, { status: 'completed' }] as never);
  const screen = await show();
  expect(await screen.findByText('2 ta amal natijasi tekshirilmagan')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('2 ta amal natijasi tekshirilmagan. Amallar jurnalini ochish'));
  expect(mockNavigate).toHaveBeenCalledWith('Sync');
});

test('a journal that cannot be read hides the card instead of breaking the home screen', async () => {
  jest.mocked(listFinancialIntents).mockRejectedValue(Error('storage'));
  const screen = await show();
  expect(screen.queryByText(/tekshirilmagan/)).toBeNull();
});
