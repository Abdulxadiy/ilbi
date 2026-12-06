// Customer credit (nasiya) limit, F-30. The server decides; these helpers only show it.
import { formatNumber } from './displayFormat.js';

const cents = (value) => Math.round(Number(value || 0) * 100) / 100;

export const formatUzs = (value) => `${formatNumber(cents(value))} UZS`;

/** True when the customer has a limit; null, undefined and '' mean "no limit". */
export function hasDebtLimit(customer) {
  const limit = customer?.debt_limit_uzs;
  return limit !== null && limit !== undefined && limit !== '';
}

/**
 * What the till shows for a customer with a limit, or null without one.
 * A negative balance is money the customer left with the shop, so it adds to the room.
 */
export function debtLimitState(customer, saleTotal = 0) {
  if (!hasDebtLimit(customer)) return null;
  const limit = cents(customer.debt_limit_uzs);
  const debt = cents(customer.debt_balance_uzs);
  const after = cents(debt + Number(saleTotal || 0));
  return {
    limit,
    debt,
    available: Math.max(cents(limit - debt), 0),
    after,
    over: Math.max(cents(after - limit), 0),
  };
}

export function isDebtLimitError(error) {
  return error?.data?.code === 'debt_limit_exceeded' && Boolean(error.data.debt_limit);
}

/** Rows of figures from the server's refusal, in the order a cashier reads them. */
export function debtLimitRows(figures) {
  return [
    ['Nasiya limiti', formatUzs(figures.limit_uzs)],
    ['Hozirgi qarz', formatUzs(figures.debt_uzs)],
    ['Bu savdo', formatUzs(figures.sale_uzs)],
    ['Savdodan keyin', formatUzs(figures.debt_after_uzs)],
    ['Limitdan oshadi', formatUzs(cents(figures.debt_after_uzs) - cents(figures.limit_uzs))],
  ];
}

/**
 * Parses the limit typed on a customer's card: whole or with up to 2 decimals, spaces and a
 * comma allowed. Returns a string for the API, or an error message.
 */
export function parseLimitInput(text) {
  const value = String(text ?? '').replace(/[\s  ]/g, '').replace(',', '.');
  if (!value) return { error: 'Limit summasini kiriting.' };
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return { error: 'Limit 0 yoki musbat summa bo‘lishi kerak (ko‘pi bilan 2 xona tiyin).' };
  return { value };
}
