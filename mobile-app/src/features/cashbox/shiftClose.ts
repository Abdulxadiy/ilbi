import { tryMoney } from '../../domain/money';
import { formatAmount } from '../reports/model';

/** What the counted cash differs from what the drawer should hold; null until a sum is typed. */
export function shiftDifference(values: Record<string, string>, uzs: string, usd: string): { even: boolean; text: string } | null {
  const countedUzs = tryMoney(uzs), countedUsd = tryMoney(usd || '0');
  if (countedUzs === null || countedUsd === null) return null;
  const diffUzs = Math.round((countedUzs - Number(values.expected_cash_uzs || 0)) * 100) / 100;
  const diffUsd = Math.round((countedUsd - Number(values.expected_cash_usd || 0)) * 100) / 100;
  if (!diffUzs && !diffUsd) return { even: true, text: 'Kassa to‘liq: farq yo‘q.' };
  const part = (value: number, unit: string) => (value > 0 ? '+' : '−') + formatAmount(Math.abs(value)) + ' ' + unit;
  const parts = [diffUzs ? part(diffUzs, 'so‘m') : '', diffUsd ? part(diffUsd, '$') : ''].filter(Boolean).join(', ');
  return { even: false, text: `Farq: ${parts} (${(diffUzs || diffUsd) > 0 ? 'ortiqcha' : 'kam'}).` };
}
