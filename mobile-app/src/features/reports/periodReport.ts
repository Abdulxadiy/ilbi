import { isIsoDate } from '../../domain/date';
import { MONTHS, dayLabel, type DayRange } from '../../domain/dateRange';
import { decimal, formatAmount, requiredDecimal } from './model';
import type { DailyCurrency } from './dailySummary';
import type { ExcelFile } from './excelFile';

// The period (monthly) report: the server's overview page, checked before it is shown, and its
// workbook of several sheets. Names and file names are the server's and the web's.
export type OverviewKind = 'money' | 'count' | 'percent';
export type OverviewRow = { key: string; label: string; value: string | null; kind: OverviewKind; note: string };
export type OverviewSection = { key: string; title: string; rows: OverviewRow[] };
export type PeriodReport = {
  currency: DailyCurrency; dateFrom: string; dateTo: string; title: string;
  overview: OverviewSection[]; productsCount: number; notes: { label: string; text: string }[];
};
export const PERIOD_SHEETS = ['Umumiy', 'Kunma-kun', 'Tovarlar', 'Kategoriyalar', 'Sotuvchilar', 'Xarajatlar', 'Qo‘llanma'];

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** One whole calendar month: the server then calls it a monthly report. */
export function isWholeMonth(range: DayRange): boolean {
  const { dateFrom, dateTo } = range;
  if (!isIsoDate(dateFrom) || !isIsoDate(dateTo) || dateFrom.slice(0, 7) !== dateTo.slice(0, 7) || !dateFrom.endsWith('-01')) return false;
  return Number(dateTo.slice(8, 10)) === daysInMonth(Number(dateTo.slice(0, 4)), Number(dateTo.slice(5, 7)));
}
/** "Oylik hisobot: Noyabr 2026" for a whole month, else "Davr hisoboti" (as the server titles it). */
export function periodTitle(range: DayRange): string {
  return isWholeMonth(range) ? 'Oylik hisobot: ' + MONTHS[Number(range.dateFrom.slice(5, 7)) - 1] + ' ' + range.dateFrom.slice(0, 4) : 'Davr hisoboti';
}
export function periodReportPath(range: DayRange, currency: DailyCurrency, excel = false): string {
  return '/analytics/period-report/' + (excel ? 'export/' : '') + '?date_from=' + range.dateFrom + '&date_to=' + range.dateTo + '&currency=' + currency;
}
/** The same name the server gives the workbook. */
export function periodReportFileName(range: DayRange, currency: DailyCurrency): string {
  return isWholeMonth(range)
    ? 'ilbi-oylik-hisobot-' + range.dateFrom.slice(0, 7) + '-' + currency + '.xlsx'
    : 'ilbi-davr-hisoboti-' + range.dateFrom + '-' + range.dateTo + '-' + currency + '.xlsx';
}
export function periodExcel(range: DayRange, currency: DailyCurrency): ExcelFile {
  return { path: periodReportPath(range, currency, true), fileName: periodReportFileName(range, currency), dialogTitle: periodTitle(range) + ' (Excel)' };
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Server ' + what + 'ni tasdiqlamadi.');
  return value as Record<string, unknown>;
}
const text = (value: unknown, what: string) => {
  if (typeof value !== 'string' || !value.trim()) throw Error('Server ' + what + 'ni tasdiqlamadi.');
  return value;
};
function overviewRow(value: unknown): OverviewRow {
  const row = record(value, 'hisobot qatori');
  const kind = row.kind;
  if (kind !== 'money' && kind !== 'count' && kind !== 'percent') throw Error('Hisobot qatori turi tasdiqlanmadi.');
  let figure: string | null;
  if (kind === 'count') {
    const count = Number(row.value);
    if (!Number.isSafeInteger(count) || count < 0) throw Error('Hisobotdagi son tasdiqlanmadi.');
    figure = String(count);
  } else if (kind === 'percent') figure = row.value == null ? null : decimal(row.value);
  else figure = requiredDecimal(row.value);
  return { key: text(row.key, 'qator kaliti'), label: text(row.label, 'qator nomi'), value: figure, kind, note: typeof row.note === 'string' ? row.note : '' };
}
export function parsePeriodReport(value: unknown): PeriodReport {
  const body = record(value, 'davr hisoboti');
  if (body.currency !== 'UZS' && body.currency !== 'USD') throw Error('Hisobot valyutasi tasdiqlanmadi.');
  if (typeof body.date_from !== 'string' || !isIsoDate(body.date_from) || typeof body.date_to !== 'string' || !isIsoDate(body.date_to)) throw Error('Hisobot sanasi tasdiqlanmadi.');
  if (!Array.isArray(body.overview)) throw Error('Hisobot bo‘limlari tasdiqlanmadi.');
  const overview = body.overview.map(item => {
    const section = record(item, 'hisobot bo‘limi');
    if (!Array.isArray(section.rows)) throw Error('Hisobot bo‘limi qatorlari tasdiqlanmadi.');
    return { key: text(section.key, 'bo‘lim kaliti'), title: text(section.title, 'bo‘lim nomi'), rows: section.rows.map(overviewRow) };
  });
  const productsCount = Number(body.products_count ?? 0);
  const notes = Array.isArray(body.notes) ? body.notes.map(note => record(note, 'izoh')).filter(note => typeof note.label === 'string' && typeof note.text === 'string')
    .map(note => ({ label: String(note.label), text: String(note.text) })) : [];
  return {
    currency: body.currency, dateFrom: body.date_from, dateTo: body.date_to, title: text(body.title, 'hisobot nomi'), overview,
    productsCount: Number.isSafeInteger(productsCount) && productsCount >= 0 ? productsCount : 0, notes,
  };
}
/** "1 250 000 UZS", "48 ta", "23,5%" or a dash for a share of nothing. */
export function overviewValue(row: OverviewRow, currency: DailyCurrency): string {
  if (row.kind === 'count') return row.value + ' ta';
  if (row.kind === 'percent') return row.value == null ? '—' : formatAmount(String(Math.round(Number(row.value) * 1000) / 10), 1) + '%';
  return formatAmount(row.value) + ' ' + currency;
}
/** "01.11.2026 – 30.11.2026" */
export const periodDays = (report: Pick<PeriodReport, 'dateFrom' | 'dateTo'>) => dayLabel(report.dateFrom) + ' – ' + dayLabel(report.dateTo);
