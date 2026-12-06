import { isIsoDate } from '../../domain/date';
import { requiredDecimal } from './model';

// Day-by-day summary report (F-27): the server's figures, checked before they are shown.
export type DailyCurrency = 'UZS' | 'USD';
export type DailyPeriod = 'today' | 'week' | 'month' | 'last_month';
export type DailyRange = { dateFrom: string; dateTo: string };
export const DAILY_PERIODS: { value: DailyPeriod; label: string }[] = [
  { value: 'today', label: 'Bugun' }, { value: 'week', label: '7 kun' }, { value: 'month', label: 'Shu oy' }, { value: 'last_month', label: 'O‘tgan oy' },
];
export const MONEY_KEYS = [
  'intake', 'supplier_returns', 'supplier_paid', 'sales', 'returned', 'cash', 'card', 'debt', 'debt_collected', 'discount',
  'gross_profit', 'expenses', 'write_offs', 'net_profit',
] as const;
export type MoneyKey = (typeof MONEY_KEYS)[number];
export type DailyFigures = { receipts: number } & Record<MoneyKey, string>;
export type DailyRow = DailyFigures & { date: string };
export type DailySummary = { currency: DailyCurrency; dateFrom: string; dateTo: string; days: DailyRow[]; totals: DailyFigures; notes: { label: string; text: string }[] };
// The order a shop reads its day, as on the web page and in the Excel file.
export const DAILY_LINES: { key: MoneyKey | 'receipts'; label: string }[] = [
  { key: 'sales', label: 'Savdo' }, { key: 'receipts', label: 'Cheklar' }, { key: 'returned', label: 'Qaytarildi' },
  { key: 'cash', label: 'Naqd' }, { key: 'card', label: 'Karta' }, { key: 'debt', label: 'Nasiya' }, { key: 'debt_collected', label: 'Qaytgan qarz' },
  { key: 'discount', label: 'Chegirma' },
  { key: 'gross_profit', label: 'Yalpi foyda' }, { key: 'expenses', label: 'Xarajat' }, { key: 'write_offs', label: 'Hisobdan chiqarildi (tannarx)' },
  { key: 'net_profit', label: 'Sof foyda' }, { key: 'intake', label: 'Kirim (tannarx)' }, { key: 'supplier_returns', label: 'Ta’minotchiga qaytarildi (tannarx)' },
  { key: 'supplier_paid', label: 'Ta’minotchiga to‘landi' },
];
const WEEKDAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];

/** The shop's calendar day (Tashkent), "2026-12-06". */
export function shopToday(now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}
const utc = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
const dayKey = (time: number) => new Date(time).toISOString().slice(0, 10);

export function dailyRange(period: DailyPeriod, today: string): DailyRange {
  const at = new Date(utc(today));
  if (period === 'today') return { dateFrom: today, dateTo: today };
  if (period === 'week') return { dateFrom: dayKey(utc(today) - 6 * 86400000), dateTo: today };
  if (period === 'last_month') {
    return { dateFrom: dayKey(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 1, 1)), dateTo: dayKey(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 0)) };
  }
  return { dateFrom: today.slice(0, 8) + '01', dateTo: today };
}
export function dailySummaryPath(range: DailyRange, currency: DailyCurrency, excel = false): string {
  const query = 'date_from=' + range.dateFrom + '&date_to=' + range.dateTo + '&currency=' + currency;
  return '/analytics/daily-summary/' + (excel ? 'export/' : '') + '?' + query;
}
export function dailyFileName(range: DailyRange, currency: DailyCurrency): string {
  return 'ilbi-kunlik-hisobot-' + range.dateFrom + '-' + range.dateTo + '-' + currency + '.xlsx';
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Server ' + what + 'ni tasdiqlamadi.');
  return value as Record<string, unknown>;
}
function figures(value: unknown): DailyFigures {
  const row = record(value, 'hisobot qatori');
  const receipts = Number(row.receipts);
  if (!Number.isSafeInteger(receipts) || receipts < 0) throw Error('Cheklar soni tasdiqlanmadi.');
  // A server from before till discounts (F-03) sends no discount column: none were given there.
  const money = Object.fromEntries(MONEY_KEYS.map(key => [key, key === 'discount' && row[key] == null ? '0.00' : requiredDecimal(row[key])])) as Record<MoneyKey, string>;
  return { receipts, ...money };
}
function day(value: unknown): string {
  if (typeof value !== 'string' || !isIsoDate(value)) throw Error('Hisobot sanasi tasdiqlanmadi.');
  return value;
}
export function parseDailySummary(value: unknown): DailySummary {
  const body = record(value, 'kunma-kun hisobot');
  if (body.currency !== 'UZS' && body.currency !== 'USD') throw Error('Hisobot valyutasi tasdiqlanmadi.');
  if (!Array.isArray(body.days) || body.days.length > 366) throw Error('Hisobot kunlari tasdiqlanmadi.');
  const notes = Array.isArray(body.notes) ? body.notes.map(note => record(note, 'izoh')).filter(note => typeof note.label === 'string' && typeof note.text === 'string')
    .map(note => ({ label: String(note.label), text: String(note.text) })) : [];
  return {
    currency: body.currency, dateFrom: day(body.date_from), dateTo: day(body.date_to),
    days: body.days.map(row => ({ date: day(record(row, 'hisobot qatori').date), ...figures(row) })),
    totals: figures(body.totals), notes,
  };
}
/** Days on which anything happened, newest first. */
export function activeDailyRows(days: DailyRow[]): DailyRow[] {
  return days.filter(row => row.receipts > 0 || MONEY_KEYS.some(key => Number(row[key]) !== 0)).reverse();
}
/** "06.12.2026 · yakshanba" */
export function dailyDayLabel(key: string): string {
  return key.slice(8, 10) + '.' + key.slice(5, 7) + '.' + key.slice(0, 4) + ' · ' + WEEKDAYS[new Date(utc(key)).getUTCDay()];
}
