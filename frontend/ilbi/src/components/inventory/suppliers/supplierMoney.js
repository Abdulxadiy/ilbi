// Pure helpers for what the shop owes its suppliers. The server sends money as
// "123.45" strings per currency; sums are done in tiyin so they never drift.

import { formatMoney } from '../../../utils/displayFormat.js';

export const PAYMENT_STATUSES = {
  // Paid as the goods were taken; ``paid`` is a debt that was paid off later.
  paidAtOnce: { label: 'Naqdga', color: '#047857', background: 'rgba(16, 185, 129, 0.14)' },
  paid: { label: 'Nasiya · to‘langan', color: '#047857', background: 'rgba(16, 185, 129, 0.14)' },
  partial: { label: 'Nasiya · qisman to‘langan', color: '#b45309', background: 'rgba(245, 158, 11, 0.14)' },
  unpaid: { label: 'Nasiya · to‘lanmagan', color: '#b91c1c', background: 'rgba(239, 68, 68, 0.12)' },
  overdue: { label: 'Nasiya · muddati o‘tgan', color: '#ffffff', background: '#b91c1c' },
};

export const PAYMENT_FILTERS = [
  { value: 'all', label: 'Nasiya va naqd: hammasi' },
  { value: 'terms-credit', label: 'Nasiyaga olingan' },
  { value: 'terms-paid', label: 'Naqdga olingan' },
  { value: 'open', label: 'Nasiya: to‘lanmagan va qisman' },
  { value: 'overdue', label: 'Nasiya: muddati o‘tgan' },
  { value: 'paid', label: 'To‘liq to‘langan' },
];

/** A PAYMENT_FILTERS value as the documents list takes it: ``terms`` or ``payment``. */
export function paymentFilterParams(value) {
  if (!value || value === 'all') return {};
  return value.startsWith('terms-') ? { terms: value.slice(6) } : { payment: value };
}

export const METHODS = [
  { value: 'cash', label: 'Kassadan naqd' },
  { value: 'card', label: 'Karta' },
  { value: 'bank', label: 'Bank o‘tkazmasi' },
  { value: 'other', label: 'Boshqa' },
];

export const BALANCE_FILTERS = [
  { value: 'all', label: 'Barcha balanslar' },
  { value: 'owed', label: 'Qarzimiz bor' },
  { value: 'advance', label: 'Haqqimiz bor' },
  { value: 'overdue', label: 'Muddati o‘tgan' },
];

export const CURRENCIES = ['UZS', 'USD'];

const tiyin = value => Math.round(Number(value || 0) * 100);
const fromTiyin = amount => (amount / 100).toFixed(2);

/** {UZS: "1.50"} → [{currency, amount (tiyin), owed: bool}], UZS first, zero left out. */
export function balanceEntries(balances) {
  return Object.entries(balances || {})
    .map(([currency, value]) => ({ currency, amount: tiyin(value) }))
    .filter(entry => entry.amount !== 0)
    .sort((a, b) => (a.currency === 'UZS' ? -1 : b.currency === 'UZS' ? 1 : a.currency.localeCompare(b.currency)))
    .map(entry => ({ ...entry, owed: entry.amount > 0 }));
}

export function moneyOf(amountInTiyin, currency) {
  return formatMoney(Number(fromTiyin(amountInTiyin)), currency || 'UZS');
}

/** "15 000 UZS · 31 USD" (absolute values); "—" when there is nothing. */
export function amountsText(amounts) {
  const entries = Object.entries(amounts || {}).filter(([, value]) => tiyin(value) !== 0);
  if (!entries.length) return '—';
  return entries.map(([currency, value]) => moneyOf(Math.abs(tiyin(value)), currency)).join(' · ');
}

/** "Qarzimiz: 15 000 UZS · Haqqimiz: 5 USD", or "Hisob-kitob yo‘q". */
export function balanceText(balances) {
  const entries = balanceEntries(balances);
  if (!entries.length) return 'Hisob-kitob yo‘q';
  return entries.map(entry => `${entry.owed ? 'Qarzimiz' : 'Haqqimiz'}: ${moneyOf(Math.abs(entry.amount), entry.currency)}`).join(' · ');
}

/** What is still unpaid on a completed intake, per currency, as "123.45" strings. */
export function remainingTotals(document) {
  const result = {};
  for (const [currency, total] of Object.entries(document?.cost_totals || {})) {
    const left = tiyin(total) - tiyin(document?.paid_totals?.[currency]);
    if (left > 0) result[currency] = fromTiyin(left);
  }
  return result;
}

/** The badge for a document row: overdue wins over unpaid or partial. Null when not a supplier's intake. */
export function paymentBadge(document) {
  if (!document?.payment_status) return null;
  if (document.payment_overdue) return { key: 'overdue', ...PAYMENT_STATUSES.overdue };
  if (document.payment_terms === 'paid' && document.payment_status === 'paid') return { key: 'paidAtOnce', ...PAYMENT_STATUSES.paidAtOnce };
  return { key: document.payment_status, ...PAYMENT_STATUSES[document.payment_status] };
}

/** "12345,5" or "12 345.50" → "12345.50"-style plain text; "" when it is not a money amount. */
export function amountInput(text) {
  const value = String(text ?? '').replace(/\s+/g, '').replace(',', '.');
  return /^\d*\.?\d{0,2}$/.test(value) ? value : null;
}

/** Problems found before sending a payment; keyed by the API field. */
export function paymentProblems({ amount, currency, method }) {
  const problems = {};
  if (!amount || !(Number(amount) > 0)) problems.amount = 'Summani kiriting.';
  if (!CURRENCIES.includes(currency)) problems.currency = 'Valyutani tanlang.';
  if (!METHODS.some(item => item.value === method)) problems.method = 'To‘lov usulini tanlang.';
  return problems;
}

/** The payment body the API takes; ``document_id`` only when a document is named. */
export function paymentPayload({ direction, amount, currency, method, documentId, note }) {
  const body = { direction, amount: Number(amount).toFixed(2), currency, method, note: (note || '').trim() };
  if (documentId) body.document_id = Number(documentId);
  return body;
}

/** A statement row's two money columns: what raised the debt and what lowered it. */
export function statementColumns(row) {
  const amount = tiyin(row.amount);
  return { increase: amount > 0 ? amount : null, decrease: amount < 0 ? -amount : null };
}
