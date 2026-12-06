// Customer credit (nasiya) limit, F-30. The server decides; these helpers only show it.
import { failureDetails } from '../../api/errors';
import { formatMoney } from '../../domain/money';
import type { SelectedCustomer } from '../cart/CartContext';

const cents = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;

export const formatUzs = (value: unknown) => `${formatMoney(cents(value))} so‘m`;

export type DebtLimitState = { limit: number; debt: number; available: number; after: number; over: number };

/** The room left under the customer's limit, or null when they have none. */
export function debtLimitState(customer: SelectedCustomer | null | undefined, saleTotal = 0): DebtLimitState | null {
  const raw = customer?.debtLimitUzs;
  if (raw === null || raw === undefined || raw === '') return null;
  const limit = cents(raw);
  const debt = cents(customer?.debtBalanceUzs);
  // A negative balance is money the customer left with the shop.
  const after = cents(debt + Number(saleTotal || 0));
  return { limit, debt, available: Math.max(cents(limit - debt), 0), after, over: Math.max(cents(after - limit), 0) };
}

export type DebtLimitRefusal = {
  limit: number; debt: number; sale: number; after: number; over: number; canOverride: boolean; message: string;
};

/** The server's refusal of a credit sale past the limit, or null for any other failure. */
export function debtLimitRefusal(error: unknown): DebtLimitRefusal | null {
  const details = failureDetails(error);
  const data = details.data as { code?: unknown; debt_limit?: Record<string, unknown> | null } | null | undefined;
  const figures = data?.debt_limit;
  if (details.status !== 400 || data?.code !== 'debt_limit_exceeded' || !figures || typeof figures !== 'object') return null;
  const limit = cents(figures.limit_uzs), after = cents(figures.debt_after_uzs);
  if (![limit, after].every(Number.isFinite)) return null;
  return {
    limit, debt: cents(figures.debt_uzs), sale: cents(figures.sale_uzs), after, over: Math.max(cents(after - limit), 0),
    canOverride: figures.can_override === true, message: details.message,
  };
}

export function refusalRows(refusal: DebtLimitRefusal): [string, string][] {
  return [
    ['Nasiya limiti', formatUzs(refusal.limit)],
    ['Hozirgi qarz', formatUzs(refusal.debt)],
    ['Bu savdo', formatUzs(refusal.sale)],
    ['Savdodan keyin', formatUzs(refusal.after)],
    ['Limitdan oshadi', formatUzs(refusal.over)],
  ];
}
