import React from 'react';
import * as Sharing from 'expo-sharing';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { request } from '../src/api/client';
import { ReportsScreen } from '../src/features/reports/ReportsScreen';
import {
  isWholeMonth, overviewValue, parsePeriodReport, periodExcel, periodReportFileName, periodReportPath, periodTitle,
} from '../src/features/reports/periodReport';
import { dailySummaryPath } from '../src/features/reports/dailySummary';
import { presetRange, shopToday } from '../src/domain/dateRange';
import { ThemeProvider } from '../src/theme/ThemeContext';

let mockTenant = { id: 10, name: 'Namuna do‘kon', is_owner: true, permissions: [] as string[] };
const mockUser = () => ({ id: 1, role: 'owner', terms_accepted: true, tenants: [mockTenant] });
jest.mock('../src/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser(), activeTenant: mockTenant }) }));
jest.mock('../src/navigation/useAppNavigation', () => ({ useAppNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }) }));
jest.mock('../src/api/client', () => ({ request: jest.fn(), captureAuthScope: jest.fn(() => ({})), assertAuthScope: jest.fn() }));
jest.mock('expo-print', () => ({ printToFileAsync: jest.fn(async () => ({ uri: 'file:///z.pdf' })) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  Directory: jest.fn(function (_parent: unknown, name: string) { return { uri: 'file:///cache/' + name + '/', name, create: jest.fn(), delete: jest.fn(), exists: true }; }),
  File: jest.fn(function (folder: { uri: string }, name: string) { return { uri: folder.uri + name, create: jest.fn(), write: jest.fn(async () => {}) }; }),
}));

const row = (key: string, label: string, value: unknown, kind = 'money', note = '') => ({ key, label, value, kind, note });
const report = (from: string, to: string, currency = 'UZS') => ({
  currency, date_from: from, date_to: to, title: periodTitle({ dateFrom: from, dateTo: to }), products_count: 48,
  overview: [
    { key: 'sales', title: 'Savdo va cheklar', rows: [row('sales', 'Savdo', '12500000.00', 'money', 'Qaytarilgan tovarlarsiz, chegirmadan keyin.'), row('receipts', 'Cheklar soni', 125, 'count')] },
    { key: 'profit', title: 'Foyda', rows: [row('margin', 'Marja', '0.2345', 'percent'), row('net_profit', 'Sof foyda', '-150000.00')] },
    { key: 'payments', title: 'To‘lov turlari', rows: [row('cash', 'Naqd', '9000000.00', 'money', '80 ta chek · 72,0%')] },
  ],
  notes: [{ label: 'Marja', text: 'Yalpi foyda ÷ Savdo.' }],
});
const MONEY = ['intake', 'supplier_returns', 'supplier_paid', 'sales', 'returned', 'cash', 'card', 'debt', 'debt_collected', 'discount', 'gross_profit', 'expenses', 'write_offs', 'net_profit'];
const daily = (from: string, to: string, currency = 'UZS') => {
  const zero = { receipts: 0, ...Object.fromEntries(MONEY.map(key => [key, '0.00'])) };
  return { currency, date_from: from, date_to: to, days: [{ date: from, ...zero }], totals: zero, notes: [] };
};
const dashboard = { kpi: { total_sales_uzs: '12500000.00', total_sales_usd: '0.00', cash_revenue_uzs: '9000000.00', card_revenue_uzs: '2500000.00', debt_sales_uzs: '1000000.00', average_check_uzs: '100000.00', total_debt_uzs: '860000.00', sales_count: 125 },
  sales_chart: [{ date: '2026-11-02', total_sales_uzs: '500000.00', total_sales_usd: '0', sales_count: 5 }, { date: '2026-11-03', total_sales_uzs: '0.00', total_sales_usd: '0', sales_count: 0 }] };

const asked = () => jest.mocked(request).mock.calls.map(([path]) => String(path));
const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
afterAll(() => { if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader); else Reflect.deleteProperty(globalThis, 'FileReader'); });

beforeEach(() => {
  jest.clearAllMocks();
  mockTenant = { id: 10, name: 'Namuna do‘kon', is_owner: true, permissions: [] };
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: jest.fn(function () {
    const reader: { result: ArrayBufferLike; onload: null | (() => void); readAsArrayBuffer: () => void } = { result: new Uint8Array([80, 75, 3]).buffer, onload: null, readAsArrayBuffer: jest.fn(() => { reader.onload?.(); }) };
    return reader as unknown as FileReader;
  }) });
  jest.mocked(request).mockImplementation(async (path: string) => {
    const url = new URL(path, 'http://test.invalid'), from = url.searchParams.get('date_from') || '', to = url.searchParams.get('date_to') || '', currency = url.searchParams.get('currency') || 'UZS';
    if (url.pathname.endsWith('/export/')) return { size: 4096 } as unknown as Blob;
    if (url.pathname === '/analytics/dashboard/') return dashboard;
    if (url.pathname === '/analytics/period-report/') return report(from, to, currency);
    if (url.pathname === '/analytics/daily-summary/') return daily(from, to, currency);
    if (url.pathname === '/cashbox/reports/') return { results: [{ id: 70, date: to, is_closed: true, closed_by_name: 'Jasur Rahimov', actual_cash_uzs: '1450000.00' }], count: 1, next: null };
    throw Error('Unexpected request ' + path);
  });
});

describe('period (monthly) report on the phone', () => {
  test('a whole month is a monthly report with the server’s name; the overview is checked', () => {
    const november = { dateFrom: '2026-11-01', dateTo: '2026-11-30' }, days = { dateFrom: '2026-11-03', dateTo: '2026-11-18' };
    expect(isWholeMonth(november)).toBe(true);
    expect(isWholeMonth({ dateFrom: '2028-02-01', dateTo: '2028-02-29' })).toBe(true);
    expect(isWholeMonth({ dateFrom: '2026-12-01', dateTo: '2026-12-06' })).toBe(false);
    expect(periodTitle(november)).toBe('Oylik hisobot: Noyabr 2026');
    expect(periodTitle(days)).toBe('Davr hisoboti');
    expect(periodReportFileName(november, 'UZS')).toBe('ilbi-oylik-hisobot-2026-11-UZS.xlsx');
    expect(periodReportFileName(days, 'USD')).toBe('ilbi-davr-hisoboti-2026-11-03-2026-11-18-USD.xlsx');
    expect(periodExcel(november, 'UZS')).toEqual({ path: '/analytics/period-report/export/?date_from=2026-11-01&date_to=2026-11-30&currency=UZS', fileName: 'ilbi-oylik-hisobot-2026-11-UZS.xlsx', dialogTitle: 'Oylik hisobot: Noyabr 2026 (Excel)' });
    const parsed = parsePeriodReport(report('2026-11-01', '2026-11-30'));
    expect(parsed.title).toBe('Oylik hisobot: Noyabr 2026');
    expect(parsed.productsCount).toBe(48);
    const [sales, receipts] = parsed.overview[0].rows, [margin, net] = parsed.overview[1].rows;
    expect(overviewValue(sales, 'UZS')).toMatch(/^12\s500\s000 UZS$/);
    expect(overviewValue(receipts, 'UZS')).toBe('125 ta');
    expect(overviewValue(margin, 'UZS')).toBe('23,5%');
    expect(overviewValue({ ...margin, value: null }, 'UZS')).toBe('—');
    expect(overviewValue(net, 'USD')).toMatch(/^-150\s000 USD$/);
    const broken = (change: (body: ReturnType<typeof report>) => unknown) => () => parsePeriodReport(change(report('2026-11-01', '2026-11-30')));
    expect(broken(body => ({ ...body, currency: 'EUR' }))).toThrow('valyutasi');
    expect(broken(body => ({ ...body, date_to: '2026-11-31' }))).toThrow('sanasi');
    expect(broken(body => ({ ...body, overview: [{ ...body.overview[0], rows: [row('sales', 'Savdo', 'abc')] }] }))).toThrow();
    expect(broken(body => ({ ...body, overview: [{ ...body.overview[0], rows: [row('receipts', 'Cheklar', -1, 'count')] }] }))).toThrow('son');
    expect(broken(body => ({ ...body, overview: [{ ...body.overview[0], rows: [row('x', 'X', '1.00', 'text')] }] }))).toThrow('turi');
  });

  test('one period drives statistics, the monthly report, day by day and the Z-reports, and their Excel files', async () => {
    const today = shopToday(), month = presetRange('month', today), last = presetRange('last_month', today);
    const screen = await render(<ThemeProvider><ReportsScreen /></ThemeProvider>);
    await screen.findByText('Savdo statistikasi');
    // This month: the dashboard's own period; the reports and Z-reports get its days.
    expect(asked()).toContain('/analytics/dashboard/?period=this_month');
    expect(asked()).toContain(periodReportPath(month, 'UZS'));
    expect(asked()).toContain(dailySummaryPath(month, 'UZS'));
    expect(asked().some(path => path.startsWith('/cashbox/reports/?date_from=' + month.dateFrom + '&date_to=' + month.dateTo))).toBe(true);
    // The day-by-day report lists the days, so the statistics do not repeat them.
    expect(screen.queryByText('Kunlar bo‘yicha savdo')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Hisobot davri: O‘tgan oy'));
    await waitFor(() => expect(asked()).toContain('/analytics/dashboard/?period=custom&start_date=' + last.dateFrom + '&end_date=' + last.dateTo));
    expect(asked()).toContain(periodReportPath(last, 'UZS'));
    expect(asked()).toContain(dailySummaryPath(last, 'UZS'));
    expect(await screen.findByText(periodTitle(last))).toBeTruthy();
    expect(screen.getByText('Savdo va cheklar')).toBeTruthy();
    // Sales and profit open first; payments wait for a tap.
    expect(screen.getByText('Qaytarilgan tovarlarsiz, chegirmadan keyin.')).toBeTruthy();
    expect(screen.queryByText('80 ta chek · 72,0%')).toBeNull();
    await fireEvent.press(screen.getByLabelText('To‘lov turlari, ochish'));
    expect(screen.getByText('80 ta chek · 72,0%')).toBeTruthy();
    expect(screen.getByText('Davrda 48 xil tovar sotilgan: hammasi Excel faylining “Tovarlar” varag‘ida.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Excel: oylik hisobot'));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/ilbi-excel-uuid-1/' + periodReportFileName(last, 'UZS'), expect.objectContaining({ dialogTitle: periodTitle(last) + ' (Excel)' })));
    expect(request).toHaveBeenCalledWith(periodReportPath(last, 'UZS', true), { responseType: 'blob' });

    await fireEvent.press(screen.getByLabelText('Hisobot valyutasi: USD'));
    await waitFor(() => expect(asked()).toContain(periodReportPath(last, 'USD')));
    expect(asked()).toContain(dailySummaryPath(last, 'USD'));

    await fireEvent.press(screen.getByText('Excel: Z-hisobotlar'));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/cashbox/reports/export/?date_from=' + last.dateFrom + '&date_to=' + last.dateTo, { responseType: 'blob' }));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenLastCalledWith('file:///cache/ilbi-excel-uuid-1/ilbi-z-hisobotlar-' + last.dateFrom + '-' + last.dateTo + '.xlsx', expect.anything()));
  });

  test('without the cost permission there is no profit report, and Excel files stay with the owner', async () => {
    mockTenant = { id: 10, name: 'Namuna do‘kon', is_owner: false, permissions: ['analytics.view_dashboard', 'cashbox.view_cashbox'] };
    const screen = await render(<ThemeProvider><ReportsScreen /></ThemeProvider>);
    await screen.findByText('Savdo statistikasi');
    expect(screen.getByLabelText('Hisobot davri: Shu oy')).toBeTruthy();
    expect(screen.queryByLabelText('Hisobot valyutasi: USD')).toBeNull();
    expect(screen.queryByTestId('period-report')).toBeNull();
    expect(screen.queryByTestId('daily-summary')).toBeNull();
    expect(screen.queryByText('Excel: Z-hisobotlar')).toBeNull();
    expect(asked().some(path => path.startsWith('/analytics/period-report/') || path.startsWith('/analytics/daily-summary/'))).toBe(false);
    // Here the statistics list the days with sales themselves.
    expect(screen.getByText('Kunlar bo‘yicha savdo')).toBeTruthy();
    expect(screen.getByText('2026-11-02')).toBeTruthy();
    expect(screen.queryByText('2026-11-03')).toBeNull();
  });
});
