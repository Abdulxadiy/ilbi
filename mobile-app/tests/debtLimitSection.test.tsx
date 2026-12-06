import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { DebtLimitSection, limitInput, parseDebtLimitCard } from '../src/features/customers/DebtLimitSection';
import { teamPresets } from '../src/features/employees/presets';
import { request } from '../src/api/client';

let mockTenant = { id: 1, name: 'Store', is_owner: true, permissions: [] as string[] };
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 7, role: mockTenant.is_owner ? 'owner' : 'staff', terms_accepted: true, tenants: [mockTenant] }, activeTenant: mockTenant }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));

let card: any;
const limit = (overrides: object = {}) => ({ counterparty_id: 5, counterparty_name: 'Aziz', limit_uzs: '100000.00', debt_uzs: '60000.00', available_uzs: '40000.00', updated_at: '2026-12-06T07:00:00Z', updated_by_name: 'Owner', can_manage: true, ...overrides });
beforeEach(() => {
  jest.clearAllMocks();
  mockTenant = { id: 1, name: 'Store', is_owner: true, permissions: [] };
  card = limit();
  jest.mocked(request).mockImplementation(async (_path: string, options?: any) => {
    if (options?.method === 'PUT') { const value = Number(options.body.limit_uzs); card = limit({ limit_uzs: value.toFixed(2), available_uzs: Math.max(value - 60000, 0).toFixed(2) }); }
    if (options?.method === 'DELETE') card = limit({ limit_uzs: null, available_uzs: null, updated_at: null, updated_by_name: null });
    return card;
  });
});
const plain = (text: string) => text.replace(/[  ]/g, ' ');
const screenText = (screen: any) => plain(JSON.stringify(screen.toJSON()));

describe('customer credit limit on the phone (F-30)', () => {
  test('the answer must be the asked customer with figures', () => {
    expect(parseDebtLimitCard(limit(), 5)).toEqual(expect.objectContaining({ limit_uzs: '100000.00', available_uzs: '40000.00', can_manage: true }));
    expect(() => parseDebtLimitCard(limit(), 6)).toThrow('nasiya limitini tasdiqlamadi');
    expect(() => parseDebtLimitCard({ ...limit(), can_manage: undefined }, 5)).toThrow();
    expect(parseDebtLimitCard(limit({ limit_uzs: null, available_uzs: null }), 5).limit_uzs).toBeNull();
  });

  test('a typed limit is checked before it is sent', () => {
    expect(limitInput('1 500 000')).toEqual({ value: '1500000' });
    expect(limitInput('0')).toEqual({ value: '0' });
    expect(limitInput('2500,5')).toEqual({ value: '2500.5' });
    for (const wrong of ['', '-5', '1.234', 'abc', '1000000000000']) expect(limitInput(wrong).error).toBeTruthy();
  });

  test('the owner sets and removes a limit', async () => {
    const screen = await render(<ThemeProvider><DebtLimitSection customerId={5} /></ThemeProvider>);
    await waitFor(() => expect(screenText(screen)).toContain('100 000 so‘m · Yana berish mumkin: 40 000 so‘m'));
    await fireEvent.press(screen.getByText('Limitni o‘zgartirish'));
    await fireEvent.changeText(screen.getByLabelText('Nasiya limiti'), '-1');
    await fireEvent.press(screen.getByText('Limitni saqlash'));
    expect(await screen.findByText(/0 yoki musbat summa/)).toBeTruthy();
    expect(request).not.toHaveBeenCalledWith('/sales/debt-limits/5/', expect.objectContaining({ method: 'PUT' }));
    await fireEvent.changeText(screen.getByLabelText('Nasiya limiti'), '150 000');
    await fireEvent.press(screen.getByText('Limitni saqlash'));
    await waitFor(() => expect(screenText(screen)).toContain('150 000 so‘m · Yana berish mumkin: 90 000 so‘m'));
    expect(request).toHaveBeenCalledWith('/sales/debt-limits/5/', expect.objectContaining({ method: 'PUT', body: { limit_uzs: '150000' } }));
    await fireEvent.press(screen.getByText('Limitni o‘zgartirish'));
    await fireEvent.press(screen.getByText('Limitni olib tashlash'));
    await waitFor(() => expect(screenText(screen)).toContain('Belgilanmagan: nasiya cheklanmagan'));
    expect(request).toHaveBeenCalledWith('/sales/debt-limits/5/', expect.objectContaining({ method: 'DELETE' }));
  });

  test('a collector sees the limit without the edit button', async () => {
    mockTenant = { id: 1, name: 'Store', is_owner: false, permissions: ['sales.record_debt_payment'] };
    card = limit({ can_manage: false });
    const screen = await render(<ThemeProvider><DebtLimitSection customerId={5} /></ThemeProvider>);
    await waitFor(() => expect(screenText(screen)).toContain('100 000 so‘m'));
    expect(screen.queryByText('Limitni o‘zgartirish')).toBeNull();
    expect(screen.queryByText('Limit belgilash')).toBeNull();
  });

  test('only the manager preset may set limits and confirm past them', () => {
    for (const preset of teamPresets) expect([preset.name, preset.codes.includes('sales.manage_debt_limit')]).toEqual([preset.name, preset.name === 'Menejer']);
  });
});
