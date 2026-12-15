import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import { cashEntriesExcel } from '../src/features/cashbox/model';
import { presetRange, shopToday } from '../src/domain/dateRange';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { CashboxScreen } from '../src/features/cashbox/CashboxScreen';
import { request } from '../src/api/client';
import { submitCashbox } from '../src/features/cashbox/commands';
import { getFinancialIntent } from '../src/api/financialIdentity';
const tenant = { id: 7, name: 'Synthetic', is_owner: true, permissions: [] };
const user = { id: 2, role: 'owner', terms_accepted: true, tenants: [tenant] };
const mockPresses: Record<string, () => Promise<void>> = {};
jest.mock('../src/components/ui/Button', () => ({ Button: (props: any) => {
  mockPresses[props.title] = props.onPress;
  return jest.requireActual('react').createElement(jest.requireActual('../src/components/ui/Button').Button, props);
} }));
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user, activeTenant: tenant }) }));
jest.mock('../src/navigation/useAppNavigation', () => ({ useAppNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn(), openDrawer: jest.fn() }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('../src/features/cashbox/commands', () => ({ submitCashbox: jest.fn(), CashboxAcceptedButUnrecorded: class extends Error {} }));
jest.mock('../src/api/financialIdentity', () => ({ getFinancialIntent: jest.fn(), confirmFinancialIdentity: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '0f7f06dc-e740-4f83-b303-e36de43b1abc' }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  Directory: jest.fn(function (_parent: unknown, name: string) { return { uri: 'file:///cache/' + name + '/', name, create: jest.fn(), delete: jest.fn(), exists: true }; }),
  File: jest.fn(function (folder: { uri: string }, name: string) { return { uri: folder.uri + name, create: jest.fn(), write: jest.fn(async () => {}) }; }),
}));
function shift(expected = '100.25') {
  return { is_open: true, shift_id: 19, shift_start: '2026-10-27T09:00:00+05:00', last_report_id: null,
    opening_cash_uzs: '100.25', opening_cash_usd: '0.00', expected_cash_uzs: expected, expected_cash_usd: '0.00',
    suggested_opening_cash_uzs: '0.00', suggested_opening_cash_usd: '0.00',
    total_sale_cash_uzs: '0.00', total_sale_cash_usd: '0.00', total_sale_card_uzs: '0.00', total_sale_card_usd: '0.00',
    total_sale_debt_uzs: '0.00', total_sale_debt_usd: '0.00', total_extra_income_uzs: '0.00', total_extra_income_usd: '0.00',
    total_expenses_uzs: '0.00', total_expenses_usd: '0.00', collected_debt_cash_uzs: '0.00', collected_debt_cash_usd: '0.00', refund_cash_uzs: '0.00', refund_cash_usd: '0.00' };
}
describe('Cashbox screen actual API flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getFinancialIntent).mockResolvedValue(null);
    jest.mocked(submitCashbox).mockResolvedValue({ id: 3 });
    jest.mocked(request).mockImplementation(async path => path.startsWith('/cashbox/shift/current/') ? shift() : path === '/cashbox/capabilities/' ? { cashbox_mutations: 1, idempotent_operations: ['open', 'close', 'income', 'expense'] } : { results: [], count: 0, next: null });
  });
  test('blank counted cash marks both fields red before any close command', async () => {
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await fireEvent.press(await screen.findByText('Smenani yopish'));
    // No dollars expected: the USD field waits until the cashier says there are some.
    expect(screen.queryByLabelText('Sanalgan naqd, dollar')).toBeNull();
    await fireEvent.press(screen.getByText('Dollar naqd ham bor'));
    await fireEvent.press(screen.getByText('Smenani yopishni tasdiqlash'));
    expect(screen.getByLabelText('Sanalgan naqd, so‘m').props['aria-invalid']).toBe(true);
    expect(screen.getByLabelText('Sanalgan naqd, dollar').props['aria-invalid']).toBe(true);
    expect(submitCashbox).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Sanalgan naqd, so‘m'), '100,25');
    expect(screen.getByLabelText('Sanalgan naqd, so‘m').props['aria-invalid']).toBe(false);
    expect(screen.getByLabelText('Sanalgan naqd, dollar').props['aria-invalid']).toBe(true);
  });
  test('the difference shows while the cash is counted, and its reason is asked only then', async () => {
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await fireEvent.press(await screen.findByText('Smenani yopish'));
    expect(screen.queryByLabelText('Farq sababi (ixtiyoriy)')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Sanalgan naqd, so‘m'), '100');
    expect(screen.getByText(/^Farq: −0,25 so‘m \(kam\)\.$/)).toBeTruthy();
    expect(screen.getByLabelText('Farq sababi (ixtiyoriy)')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Sanalgan naqd, so‘m'), '100.50');
    expect(screen.getByText(/^Farq: \+0,25 so‘m \(ortiqcha\)\.$/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Sanalgan naqd, so‘m'), '100.25');
    expect(screen.getByText('Kassa to‘liq: farq yo‘q.')).toBeTruthy();
  });
  test('income sends exact original dialog, currency, source and current shift', async () => {
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await fireEvent.press(await screen.findByLabelText('Kassaga kirim'));
    await fireEvent.changeText(screen.getByLabelText('Kassa summasi'), '12,50');
    await fireEvent.press(screen.getByLabelText('Dollar'));
    expect(screen.getByLabelText('Dollar').props.accessibilityState.checked).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Kirim manbasi'), 'Synthetic source');
    await fireEvent.changeText(screen.getByLabelText('Kassa sanasi'), '2026-10-27');
    await fireEvent.press(screen.getByText('Kassaga kirimni tasdiqlash'));
    expect(submitCashbox).toHaveBeenCalledWith('cashbox:income:0f7f06dc-e740-4f83-b303-e36de43b1abc', { amount: '12.50', currency: 'USD', source: 'Synthetic source', date: '2026-10-27', note: '', expected_shift_id: 19 }, user, tenant);
  });
  test('card refunds and voided debt show beside the sales only when the server reports them', async () => {
    const voids = { refund_card_uzs: '12000.00', refund_card_usd: '0.00', voided_debt_uzs: '7500.50', voided_debt_usd: '1.25' };
    jest.mocked(request).mockImplementation(async path => path.startsWith('/cashbox/shift/current/') ? { ...shift(), ...voids } : path === '/cashbox/capabilities/' ? {} : { results: [], count: 0, next: null });
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await screen.findByText('№ 19');
    expect(screen.getByLabelText(/^Karta qaytarish: − 12\s000 so‘m$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Bekor qilingan nasiya: − 7\s500,5 so‘m, − 1,25 \$$/)).toBeTruthy();
  });
  test('the open shift shows the cash it should hold and where it comes from, line by line', async () => {
    const busy = { ...shift('1073.25'), total_sale_cash_uzs: '1000.00', collected_debt_cash_uzs: '50.00', total_extra_income_uzs: '20.00', refund_cash_uzs: '12.00', total_expenses_uzs: '85.00',
      total_sale_card_uzs: '640.00', total_sale_debt_uzs: '95.00', discount_uzs: '15.00', discount_usd: '0.00' };
    jest.mocked(request).mockImplementation(async path => path.startsWith('/cashbox/shift/current/') ? busy : path === '/cashbox/capabilities/' ? { cashbox_mutations: 1, idempotent_operations: ['open', 'close', 'income', 'expense'] } : { results: [], count: 0, next: null });
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await screen.findByText('№ 19');
    expect(screen.getByText('Smena ochiq')).toBeTruthy();
    expect(screen.getByLabelText(/^Kassada bo‘lishi kerak: 1\s073,25 so‘m$/)).toBeTruthy();
    // Opening + cash sales + debt cash + income − refunds − expenses = the expected cash.
    for (const line of [/^Boshlang‘ich naqd: 100,25 so‘m$/, /^Naqd savdo: \+ 1\s000 so‘m$/, /^Qarzdan naqd tushum: \+ 50 so‘m$/, /^Kassaga kirim: \+ 20 so‘m$/,
      /^Naqd qaytarish: − 12 so‘m$/, /^Kassadan xarajat: − 85 so‘m$/, /^Kutilgan naqd, kassada bo‘lishi kerak: 1\s073,25 so‘m$/,
      /^Karta savdosi: 640 so‘m$/, /^Qarzga savdo: 95 so‘m$/, /^Berilgan chegirma: 15 so‘m$/]) expect(screen.getByLabelText(line)).toBeTruthy();
    expect(screen.getByLabelText('Kassaga kirim')).toBeTruthy();
    expect(screen.getByLabelText('Kassadan xarajat')).toBeTruthy();
  });
  test('a closed shift opens with the cash left in the drawer, and dollars only when asked for', async () => {
    const closed = { ...shift(), is_open: false, shift_id: null, shift_start: null, last_report_id: 5, opening_cash_uzs: '0.00', expected_cash_uzs: '0.00', suggested_opening_cash_uzs: '1500.00' };
    jest.mocked(request).mockImplementation(async path => path.startsWith('/cashbox/shift/current/') ? closed : path === '/cashbox/capabilities/' ? { cashbox_mutations: 1, idempotent_operations: ['open', 'close', 'income', 'expense'] } : { results: [], count: 0, next: null });
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await screen.findByText('Smena yopiq');
    expect(screen.getByText('Kassada qolgan naqd')).toBeTruthy();
    expect(screen.getByText(/^1\s500 so‘m$/)).toBeTruthy();
    // Nothing to count or add while the shift is closed.
    expect(screen.queryByTestId('shift-ledger')).toBeNull();
    expect(screen.queryByLabelText('Kassaga kirim')).toBeNull();
    await fireEvent.press(screen.getByText('Smenani ochish'));
    expect(screen.getByLabelText('Boshlang‘ich naqd, so‘m').props.value).toBe('1500');
    expect(screen.queryByLabelText('Boshlang‘ich naqd, dollar')).toBeNull();
    await fireEvent.press(screen.getByText('Dollar naqd ham bor'));
    await fireEvent.press(screen.getByText('Smenani ochishni tasdiqlash'));
    expect(screen.getByLabelText('Boshlang‘ich naqd, dollar').props['aria-invalid']).toBe(true);
    expect(submitCashbox).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Boshlang‘ich naqd, dollar'), '0');
    await fireEvent.press(screen.getByText('Smenani ochishni tasdiqlash'));
    await waitFor(() => expect(submitCashbox).toHaveBeenCalledWith('cashbox:open:0f7f06dc-e740-4f83-b303-e36de43b1abc', { opening_cash_uzs: '1500.00', opening_cash_usd: '0.00', expected_report_id: 5 }, user, tenant));
    expect(await screen.findByText('Smena ochildi.')).toBeTruthy();
  });
  test('cash entries show which way the money went, and an empty list says what is missing', async () => {
    const today = shopToday();
    jest.mocked(request).mockImplementation(async path => path.startsWith('/cashbox/shift/current/') ? shift() : path === '/cashbox/capabilities/' ? { cashbox_mutations: 1, idempotent_operations: ['open', 'close', 'income', 'expense'] }
      : String(path).startsWith('/cashbox/income/') ? { results: [{ id: 4, amount: '20000.00', currency: 'UZS', source: 'Yetkazib berish haqi', date: today, recorded_by_name: 'Dilnoza', note: 'Kuryer' }], count: 1, next: null } : { results: [], count: 0, next: null });
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    expect(await screen.findByLabelText(/^Yetkazib berish haqi: \+20\s000 so‘m, Bugun, Dilnoza\. Kuryer$/)).toBeTruthy();
    expect(screen.getByText('1 ta kirim')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Xarajatlar'));
    expect(await screen.findByText('Bu davrda xarajat yo‘q')).toBeTruthy();
    expect(screen.getByText('Qo‘shish uchun yuqoridagi «Xarajat» tugmasini bosing.')).toBeTruthy();
  });
  test('old server remains readable but exposes no mutation button', async () => {
    jest.mocked(request).mockImplementation(async path => path.startsWith('/cashbox/shift/current/') ? shift() : path === '/cashbox/capabilities/' ? {} : { results: [], count: 0, next: null });
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await screen.findByText('№ 19');
    expect(screen.queryByText('Smenani yopish')).toBeNull();
    expect(screen.queryByLabelText('Kassaga kirim')).toBeNull();
    expect(screen.queryByLabelText('Kassadan xarajat')).toBeNull();
    // Only the lines with money in them: the rest would be a list of zeros.
    expect(screen.getByLabelText(/^Boshlang‘ich naqd: 100,25 so‘m$/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Naqd qaytarish:/)).toBeNull();
    expect(screen.queryByLabelText(/^(Karta qaytarish|Bekor qilingan nasiya|Berilgan chegirma):/)).toBeNull();
  });
  test('unknown write freezes the draft and keeps original payload for retry', async () => {
    jest.mocked(submitCashbox).mockRejectedValueOnce(Error('Disconnected'));
    jest.mocked(getFinancialIntent).mockResolvedValue({ status: 'pending' } as any);
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await fireEvent.press(await screen.findByLabelText('Kassaga kirim'));
    await fireEvent.changeText(screen.getByLabelText('Kassa summasi'), '3.25');
    await fireEvent.changeText(screen.getByLabelText('Kirim manbasi'), 'Synthetic');
    await fireEvent.press(screen.getByText('Kassaga kirimni tasdiqlash'));
    expect(await screen.findByText('Disconnected')).toBeTruthy();
    expect(screen.getByLabelText('Kassa summasi').props.editable).toBe(false);
    const first = jest.mocked(submitCashbox).mock.calls[0];
    await fireEvent.press(screen.getByText('Asl amalni tekshirish'));
    expect(jest.mocked(submitCashbox).mock.calls[1]).toEqual(first);
  });
  test('a successful completed dialog cannot be resent by its queued callback', async () => {
    const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
    await fireEvent.press(await screen.findByText('Smenani yopish'));
    await fireEvent.changeText(screen.getByLabelText('Sanalgan naqd, so‘m'), '100.25');
    // Retain the original press callback, as an already queued native event could.
    const onPress = mockPresses['Smenani yopishni tasdiqlash'];
    await act(async () => { await onPress(); });
    await act(async () => { await onPress(); });
    expect(submitCashbox).toHaveBeenCalledTimes(1);
    expect(jest.mocked(submitCashbox).mock.calls[0][1]).toMatchObject({ shift_id: 19, expected_cash_uzs: '100.25', expected_cash_usd: '0.00', actual_cash_uzs: '100.25', actual_cash_usd: '0.00' });
  });
  test('entries follow the chosen days, and the owner’s Excel follows the tab and the days', async () => {
    const reader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
    Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: jest.fn(function () {
      const file: { result: ArrayBufferLike; onload: null | (() => void); readAsArrayBuffer: () => void } = { result: new Uint8Array([80, 75, 3]).buffer, onload: null, readAsArrayBuffer: jest.fn(() => { file.onload?.(); }) };
      return file as unknown as FileReader;
    }) });
    try {
      const handler = jest.mocked(request).getMockImplementation()!;
      jest.mocked(request).mockImplementation(async (path, options) => String(path).includes('/export/') ? { size: 2048 } as unknown as Blob : handler(path, options));
      const week = presetRange('week', shopToday());
      expect(cashEntriesExcel('expenses', week)).toEqual({ path: '/cashbox/expenses/export/?date_from=' + week.dateFrom + '&date_to=' + week.dateTo, fileName: 'ilbi-kassa-chiqimlari-' + week.dateFrom + '-' + week.dateTo + '.xlsx', dialogTitle: 'Kassa chiqimlari (Excel)' });
      expect(cashEntriesExcel('income', { dateFrom: '', dateTo: '' }).path).toBe('/cashbox/income/export/');
      const screen = await render(<ThemeProvider><CashboxScreen /></ThemeProvider>);
      await screen.findByText('№ 19');
      // "Barcha vaqt" first: the list without days, as before.
      expect(jest.mocked(request).mock.calls.some(([path]) => String(path).startsWith('/cashbox/income/') && !String(path).includes('date_from'))).toBe(true);
      await fireEvent.press(screen.getByLabelText('Yozuvlar sanasi: 7 kun'));
      await waitFor(() => expect(jest.mocked(request).mock.calls.some(([path]) => String(path).startsWith('/cashbox/income/?date_from=' + week.dateFrom + '&date_to=' + week.dateTo))).toBe(true));
      await fireEvent.press(screen.getByLabelText('Xarajatlar'));
      expect(screen.getByLabelText('Xarajatlar').props.accessibilityState.selected).toBe(true);
      await waitFor(() => expect(jest.mocked(request).mock.calls.some(([path]) => String(path).startsWith('/cashbox/expenses/?date_from=' + week.dateFrom))).toBe(true));
      await fireEvent.press(screen.getByLabelText('Excel: chiqimlar'));
      await waitFor(() => expect(request).toHaveBeenCalledWith(cashEntriesExcel('expenses', week).path, { responseType: 'blob' }));
      await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/ilbi-excel-0f7f06dc-e740-4f83-b303-e36de43b1abc/ilbi-kassa-chiqimlari-' + week.dateFrom + '-' + week.dateTo + '.xlsx', expect.anything()));
    } finally { if (reader) Object.defineProperty(globalThis, 'FileReader', reader); else Reflect.deleteProperty(globalThis, 'FileReader'); }
  });
});
