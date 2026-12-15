import { dayLabel, shiftDayKey, shopToday } from '../../domain/dateRange';
import { formatAmount } from '../reports/model';

/** Which way a line moves the drawer: in (+), out (−), or neither. */
export type LineSign = 1 | -1 | 0;
export type LedgerSpec = { field: string; label: string; sign: LineSign };
export type LedgerLine = LedgerSpec & { uzs: string; usd: string };

/** The drawer's cash, in the server's order: these lines add up to the expected cash. */
export const CASH_LINES: LedgerSpec[] = [
  { field: 'opening_cash', label: 'Boshlang‘ich naqd', sign: 0 },
  { field: 'total_sale_cash', label: 'Naqd savdo', sign: 1 },
  { field: 'collected_debt_cash', label: 'Qarzdan naqd tushum', sign: 1 },
  { field: 'total_extra_income', label: 'Kassaga kirim', sign: 1 },
  { field: 'refund_cash', label: 'Naqd qaytarish', sign: -1 },
  { field: 'total_expenses', label: 'Kassadan xarajat', sign: -1 },
];

/** The shift's money that never enters the drawer. */
export const OTHER_LINES: LedgerSpec[] = [
  { field: 'total_sale_card', label: 'Karta savdosi', sign: 0 },
  { field: 'refund_card', label: 'Karta qaytarish', sign: -1 },
  { field: 'total_sale_debt', label: 'Qarzga savdo', sign: 0 },
  { field: 'voided_debt', label: 'Bekor qilingan nasiya', sign: -1 },
  { field: 'discount', label: 'Berilgan chegirma', sign: 0 },
  { field: 'promotion', label: 'Aksiyalar', sign: 0 },
  { field: 'bonus', label: 'Bonus bilan to‘landi', sign: 0 },
];

/** The lines with money in them; `always` keeps a line even at zero. A field an older server leaves out is skipped. */
export function ledgerLines(values: Record<string, string>, specs: LedgerSpec[], always: string[] = []): LedgerLine[] {
  return specs.flatMap(spec => {
    const uzs = values[spec.field + '_uzs'], usd = values[spec.field + '_usd'];
    if (uzs === undefined) return [];
    if (!always.includes(spec.field) && !Number(uzs) && !Number(usd || 0)) return [];
    return [{ ...spec, uzs, usd: usd || '0' }];
  });
}

/** "+ 1 180 000", "− 12 000", "250 000": a ledger amount with the way it moves the drawer. */
export const signed = (value: string | number, sign: LineSign) => (sign > 0 ? '+ ' : sign < 0 ? '− ' : '') + formatAmount(Math.abs(Number(value)));
export const som = (value: string | number) => formatAmount(value) + ' so‘m';
export const dollars = (value: string | number) => formatAmount(value) + ' $';

const clock = (date: Date) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }).format(date);

/** "Bugun 09:00 dan · 3 soat 20 daqiqa": when the shift started, in shop time, and how long it has run. */
export function shiftAge(startedAt: string | null, now = Date.now()): string {
  if (!startedAt) return '';
  const start = new Date(startedAt);
  if (Number.isNaN(start.getTime())) return '';
  const day = shopToday(start.getTime()), today = shopToday(now);
  const when = day === today ? 'Bugun' : day === shiftDayKey(today, -1) ? 'Kecha' : dayLabel(day).slice(0, 5);
  const minutes = Math.max(0, Math.floor((now - start.getTime()) / 60000));
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), rest = minutes % 60;
  const length = days ? `${days} kun ${hours} soat` : hours ? `${hours} soat ${rest} daqiqa` : rest ? `${rest} daqiqa` : 'hozirgina';
  return `${when} ${clock(start)} dan · ${length}`;
}
