import React from 'react';
import * as Sharing from 'expo-sharing';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { request } from '../src/api/client';
import { DailySummarySection } from '../src/features/reports/DailySummarySection';
import {
  activeDailyRows, DAILY_LINES, dailyDayLabel, dailyExcel, dailyFileName, dailySummaryPath, parseDailySummary, type DailyRow,
} from '../src/features/reports/dailySummary';
import { presetRange, shopToday } from '../src/domain/dateRange';
import { shareServerExcel } from '../src/features/reports/excelShare';
import { ThemeProvider } from '../src/theme/ThemeContext';

const mockWrite = jest.fn(async () => {}), mockFolderDelete = jest.fn();
let mockFolderExists = true;
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'owner', terms_accepted: true, tenants: [{ id: 10, is_owner: true, permissions: [] }] }, activeTenant: { id: 10, is_owner: true, permissions: [] } }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  Directory: jest.fn(function (_parent: unknown, name: string) { return { uri: 'file:///cache/' + name + '/', name, create: jest.fn(), delete: mockFolderDelete, get exists() { return mockFolderExists; } }; }),
  File: jest.fn(function (folder: { uri: string }, name: string) { return { uri: folder.uri + name, create: jest.fn(), write: mockWrite }; }),
}));

const MONEY = ['intake', 'supplier_returns', 'supplier_paid', 'sales', 'returned', 'cash', 'card', 'debt', 'debt_collected', 'gross_profit', 'expenses', 'salaries', 'write_offs', 'net_profit'];
const quiet = (date: string) => ({ date, receipts: 0, ...Object.fromEntries(MONEY.map(key => [key, '0.00'])) });
const busy = (date: string, sales: string, net: string) => ({ ...quiet(date), receipts: 3, sales, cash: sales, gross_profit: net, net_profit: net });
const sample = (currency = 'UZS') => ({
  currency, date_from: '2026-12-01', date_to: '2026-12-03',
  days: [busy('2026-12-01', '120000.00', '30000.00'), quiet('2026-12-02'), busy('2026-12-03', '50000.00', '-12000.00')],
  totals: { ...quiet('x'), date: undefined, receipts: 6, sales: '170000.00', cash: '170000.00', gross_profit: '18000.00', net_profit: '18000.00' },
  notes: [{ label: 'Sof foyda', text: 'Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi.' }],
});

const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
afterAll(() => { if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader); else Reflect.deleteProperty(globalThis, 'FileReader'); });

beforeEach(() => {
  jest.clearAllMocks();
  mockFolderExists = true;
  // Like RN's Blob: no browser-only arrayBuffer, so the file is read with FileReader.
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: jest.fn(function () {
    const reader: { result: ArrayBufferLike; onload: null | (() => void); readAsArrayBuffer: () => void } = { result: new Uint8Array([80, 75, 3]).buffer, onload: null, readAsArrayBuffer: jest.fn(() => { reader.onload?.(); }) };
    return reader as unknown as FileReader;
  }) });
  jest.mocked(request).mockImplementation(async (path: string) => {
    if (path.startsWith('/analytics/daily-summary/export/')) return { size: 2048 } as unknown as Blob;
    if (path.startsWith('/analytics/daily-summary/')) return sample(path.includes('currency=USD') ? 'USD' : 'UZS');
    throw Error('Unexpected request ' + path);
  });
});

describe('day-by-day summary on the phone (F-27)', () => {
  test('periods count from the Tashkent day, across month and year ends', () => {
    expect(shopToday(Date.UTC(2026, 11, 5, 19, 30))).toBe('2026-12-06');
    expect(shopToday(Date.UTC(2026, 11, 5, 18, 59))).toBe('2026-12-05');
    expect(presetRange('today', '2026-12-06')).toEqual({ dateFrom: '2026-12-06', dateTo: '2026-12-06' });
    expect(presetRange('week', '2026-12-06')).toEqual({ dateFrom: '2026-11-30', dateTo: '2026-12-06' });
    expect(presetRange('month', '2026-12-06')).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-12-06' });
    expect(presetRange('last_month', '2026-01-15')).toEqual({ dateFrom: '2025-12-01', dateTo: '2025-12-31' });
    expect(presetRange('last_month', '2028-03-31')).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
    const range = { dateFrom: '2026-12-01', dateTo: '2026-12-06' };
    expect(dailySummaryPath(range, 'USD')).toBe('/analytics/daily-summary/?date_from=2026-12-01&date_to=2026-12-06&currency=USD');
    expect(dailySummaryPath(range, 'UZS', true)).toBe('/analytics/daily-summary/export/?date_from=2026-12-01&date_to=2026-12-06&currency=UZS');
    expect(dailyFileName(range, 'UZS')).toBe('ilbi-kunlik-hisobot-2026-12-01-2026-12-06-UZS.xlsx');
    expect(dailyDayLabel('2026-12-06')).toBe('06.12.2026 · yakshanba');
  });

  test('the server’s figures are checked before they are shown', () => {
    const parsed = parseDailySummary(sample());
    expect(parsed.days).toHaveLength(3);
    expect(parsed.totals.sales).toBe('170000.00');
    expect(parsed.notes).toEqual([{ label: 'Sof foyda', text: 'Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi.' }]);
    expect(activeDailyRows(parsed.days).map((row: DailyRow) => row.date)).toEqual(['2026-12-03', '2026-12-01']);
    expect(() => parseDailySummary({ ...sample(), currency: 'EUR' })).toThrow('valyutasi');
    expect(() => parseDailySummary({ ...sample(), days: [{ ...quiet('2026-02-30') }] })).toThrow('sanasi');
    expect(() => parseDailySummary({ ...sample(), days: [{ ...quiet('2026-12-01'), sales: 'abc' }] })).toThrow();
    expect(() => parseDailySummary({ ...sample(), days: [{ ...quiet('2026-12-01'), receipts: -1 }] })).toThrow('Cheklar');
    const missing: Record<string, unknown> = { ...quiet('2026-12-01') }; delete missing.net_profit;
    expect(() => parseDailySummary({ ...sample(), days: [missing] })).toThrow();
    expect(() => parseDailySummary(null)).toThrow();
  });

  test('staff pay stands between the gross and the net profit', () => {
    expect(DAILY_LINES.map(line => line.key).slice(-7, -3)).toEqual(['expenses', 'salaries', 'write_offs', 'net_profit']);
    const paid = parseDailySummary({ ...sample(), days: [{ ...quiet('2026-12-01'), salaries: '900000.00', net_profit: '-900000.00' }] });
    expect(paid.days[0].salaries).toBe('900000.00');
    // A day with nothing but a salary is not a quiet one.
    expect(activeDailyRows(paid.days)).toHaveLength(1);
    // A server from before staff pay sends no such figure.
    const before: Record<string, unknown> = { ...quiet('2026-12-01') }; delete before.salaries;
    expect(parseDailySummary({ ...sample(), days: [before] }).days[0].salaries).toBe('0.00');
  });

  test('the section shows the totals, busy days only, and opens a day', async () => {
    const range = { dateFrom: '2026-12-01', dateTo: '2026-12-03' };
    const screen = await render(<ThemeProvider><DailySummarySection range={range} currency="UZS" /></ThemeProvider>);
    expect(await screen.findByText('Kunma-kun umumiy hisobot')).toBeTruthy();
    await screen.findByText('01.12.2026 · seshanba');
    expect(jest.mocked(request).mock.calls.map(([path]) => path)).toContain(dailySummaryPath(range, 'UZS'));
    expect(screen.queryByText('02.12.2026 · chorshanba')).toBeNull();
    expect(screen.getByText('1 kun harakatsiz o‘tdi, ular ko‘rsatilmadi.')).toBeTruthy();
    expect(screen.getByText(/Sof foyda -12/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('01.12.2026 · seshanba, batafsil'));
    expect(screen.getByLabelText('01.12.2026 · seshanba, yopish')).toBeTruthy();
    expect(screen.getAllByText('Ta’minotchiga to‘landi')).toHaveLength(2);
    await fireEvent.press(screen.getByText('Qanday hisoblanadi?'));
    expect(screen.getByText('Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi.')).toBeTruthy();
    // The screen's days and currency drive the report.
    const lastMonth = { dateFrom: '2026-11-01', dateTo: '2026-11-30' };
    await screen.rerender(<ThemeProvider><DailySummarySection range={lastMonth} currency="USD" /></ThemeProvider>);
    await waitFor(() => expect(jest.mocked(request).mock.calls.map(([path]) => path)).toContain(dailySummaryPath(lastMonth, 'USD')));
    // Its Excel button asks for the same days and currency.
    await fireEvent.press(screen.getByText('Excel: kunma-kun hisobot'));
    expect(await screen.findByText(/oynasi yopildi/)).toBeTruthy();
    expect(jest.mocked(request)).toHaveBeenCalledWith(dailySummaryPath(lastMonth, 'USD', true), { responseType: 'blob' });
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/ilbi-excel-uuid-1/ilbi-kunlik-hisobot-2026-11-01-2026-11-30-USD.xlsx', expect.objectContaining({ dialogTitle: 'Kunma-kun hisobotni saqlash' }));
  });

  test('a failed answer can be tried again', async () => {
    jest.mocked(request).mockRejectedValueOnce(Object.assign(Error('Serverda xatolik yuz berdi.'), { status: 503 }));
    const screen = await render(<ThemeProvider><DailySummarySection range={presetRange('month', shopToday())} currency="UZS" /></ThemeProvider>);
    expect(await screen.findByText(/Serverda xatolik/)).toBeTruthy();
  });

  test('Excel goes to the share sheet under its own readable name', async () => {
    const range = { dateFrom: '2026-12-01', dateTo: '2026-12-06' };
    expect(dailyExcel(range, 'UZS')).toEqual({ path: dailySummaryPath(range, 'UZS', true), fileName: 'ilbi-kunlik-hisobot-2026-12-01-2026-12-06-UZS.xlsx', dialogTitle: 'Kunma-kun hisobotni saqlash' });
    const message = await shareServerExcel(1, 10, dailyExcel(range, 'UZS'));
    expect(jest.mocked(request)).toHaveBeenCalledWith(dailySummaryPath(range, 'UZS', true), { responseType: 'blob' });
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/ilbi-excel-uuid-1/ilbi-kunlik-hisobot-2026-12-01-2026-12-06-UZS.xlsx', expect.objectContaining({ mimeType: expect.stringContaining('spreadsheetml') }));
    expect(mockWrite).toHaveBeenCalled();
    expect(mockFolderDelete).not.toHaveBeenCalled();
    expect(message).toMatch(/oynasi yopildi/);

    jest.mocked(request).mockResolvedValueOnce({ size: 0 } as unknown as Blob);
    await expect(shareServerExcel(1, 10, dailyExcel(range, 'UZS'))).rejects.toThrow('tasdiqlamadi');
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(false);
    await expect(shareServerExcel(1, 10, dailyExcel(range, 'UZS'))).rejects.toThrow('mavjud emas');
  });
});
