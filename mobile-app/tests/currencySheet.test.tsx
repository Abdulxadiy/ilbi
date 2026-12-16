import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { CurrencySheet } from '../src/features/catalog/CurrencySheet';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { request } from '../src/api/client';
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: () => ({}), assertAuthScope: jest.fn() }));
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1 }, activeTenant: { id: 2 } }) }));

const food = { id: 1, name: 'Oziq-ovqat', kod: '01', parent: null, currency: 'UZS', is_active: true };
const extras = { ...food, id: 2, name: 'Aksessuarlar', kod: '02' };
const preview = (blockers: unknown[] = []) => ({ category: 2, from: 'UZS', to: 'USD', rate: '12800.00', variants: 3, in_stock: 2, stock_value: '2920000.00', stock_value_after: '228.13',
  examples: [{ name: 'Simsiz quloqchin', price: '185000.00', price_after: '14.45' }], blockers });

function serve(blockers: unknown[] = []) {
  jest.mocked(request).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (path === '/tenants/current/') return { id: 2, name: 'Demo', usd_rate: '12800.00' };
    if (path.startsWith('/catalog/currency-conversion/')) return options?.method === 'POST' ? { ...preview(), blockers: undefined } : preview(blockers);
    return { results: [food, extras] };
  });
}
const show = (onDone = jest.fn()) => render(<ThemeProvider><CurrencySheet onClose={jest.fn()} onDone={onDone} /></ThemeProvider>);

describe('Tovar: prices of a main category to dollars', () => {
  beforeEach(() => jest.clearAllMocks());
  test('choose a category, take the shop rate, check, confirm: one exact request', async () => {
    serve(); const onDone = jest.fn();
    const screen = await show(onDone);
    expect(await screen.findAllByText('Hozir: so‘mda')).toHaveLength(2);
    await fireEvent.press(screen.getByLabelText('Aksessuarlar: dollarga o‘tkazish'));
    await fireEvent.press(await screen.findByLabelText('Do‘kon kursini qo‘yish: 12 800 so‘m'));
    await fireEvent.press(screen.getByText('Hisoblab ko‘rish'));
    const check = jest.mocked(request).mock.calls.find(([path]) => String(path).startsWith('/catalog/currency-conversion/'));
    expect(check?.[0]).toBe('/catalog/currency-conversion/2/?currency=USD&rate=12800.00');
    expect(await screen.findByText('3 ta')).toBeTruthy();
    await fireEvent.press(screen.getByText('3 ta tovarni dollarga o‘tkazish'));
    await fireEvent.press(screen.getByText('Ha, o‘tkazish'));
    const post = jest.mocked(request).mock.calls.find(([, options]) => options?.method === 'POST');
    expect(post?.[0]).toBe('/catalog/currency-conversion/2/');
    expect(JSON.parse(post![1]!.body as string)).toEqual({ currency: 'USD', rate: '12800.00', expected_variants: 3, reason: '' });
    expect(onDone).toHaveBeenCalledWith({ category: expect.objectContaining({ id: 2 }), to: 'USD', variants: 3 });
  });
  test('goods that were already sold: the reason is shown and nothing can be confirmed', async () => {
    serve([{ reason: 'sotilgan (chek yoki B2B)', count: 3, examples: ['Non', 'Sut 1 L'] }]);
    const screen = await show();
    await fireEvent.press(await screen.findByLabelText('Oziq-ovqat: dollarga o‘tkazish'));
    await fireEvent.changeText(screen.getByLabelText('Kurs: 1 $ = ? so‘m'), '12 050');
    await fireEvent.press(screen.getByText('Hisoblab ko‘rish'));
    expect(await screen.findByText('O‘tkazib bo‘lmaydi: 3 ta sotilgan (chek yoki B2B): Non, Sut 1 L.')).toBeTruthy();
    expect(screen.queryByText('3 ta tovarni dollarga o‘tkazish')).toBeNull();
    expect(jest.mocked(request).mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });
});
