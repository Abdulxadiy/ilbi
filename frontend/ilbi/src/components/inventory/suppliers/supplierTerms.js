// How an intake is taken from its supplier: on credit («Nasiyaga»), paid at once («Naqdga») or
// part paid («Qisman to‘lab»). Pure helpers shared by «Tovar qabul qilish» and the document editor.
// Sums are in tiyin per currency, like the editors' totals; the server checks everything again.

import { CURRENCIES, METHODS, amountsText, moneyOf } from './supplierMoney.js';

export const TERMS = [
  { value: 'credit', label: 'Nasiyaga' },
  { value: 'paid', label: 'Naqdga' },
  { value: 'partial', label: 'Qisman to‘lab' },
];

/** The header fields of a new intake: on credit until the person says otherwise. */
export const EMPTY_TERMS = { paymentTerms: 'credit', paymentMethod: '', paidNowAmount: '', paidNowCurrency: 'UZS' };

const tiyin = value => Math.round(Number(value || 0) * 100);
const plain = totals => Object.fromEntries(Object.entries(totals).map(([currency, value]) => [currency, (value / 100).toFixed(2)]));
const paysNow = terms => terms === 'paid' || terms === 'partial';

export function termsFromServer(document) {
  return {
    paymentTerms: document?.payment_terms || 'credit',
    paymentMethod: document?.payment_method || '',
    paidNowAmount: document?.paid_now_amount ? String(Number(document.paid_now_amount)) : '',
    paidNowCurrency: document?.paid_now_currency || 'UZS',
  };
}

export const termsLabel = terms => TERMS.find(item => item.value === (terms || 'credit'))?.label || '';
export const methodLabel = method => METHODS.find(item => item.value === method)?.label || '';

/**
 * What the API takes. Without the payment right nothing is sent, so a draft keeps what its owner
 * chose. An intake paid in full has no due date; one without a supplier has no terms.
 */
export function termsPayload(header, { canPay }) {
  const due = header.paymentDueOn || null;
  if (!canPay) return { payment_due_on: due };
  const terms = header.supplierId ? header.paymentTerms : '';
  const partial = terms === 'partial';
  return {
    payment_due_on: terms === 'paid' ? null : due,
    payment_terms: terms,
    payment_method: paysNow(terms) ? header.paymentMethod : '',
    paid_now_amount: partial ? Number(header.paidNowAmount || 0).toFixed(2) : null,
    paid_now_currency: partial ? header.paidNowCurrency : '',
  };
}

/** {currency: tiyin} paid as the goods are taken. */
export function paidNow(header, totals) {
  if (!header.supplierId) return {};
  if (header.paymentTerms === 'paid') return Object.fromEntries(Object.entries(totals).filter(([, value]) => value > 0));
  const amount = tiyin(header.paidNowAmount);
  return header.paymentTerms === 'partial' && amount > 0 ? { [header.paidNowCurrency]: amount } : {};
}

/** The first thing wrong with the choice, or ''. ``completing`` also compares it with the goods' value. */
export function termsProblem(header, totals, { canPay, canCash, completing = false }) {
  if (!canPay || !header.supplierId || !paysNow(header.paymentTerms)) return '';
  if (!METHODS.some(item => item.value === header.paymentMethod)) return 'Pul qayerdan to‘langanini tanlang.';
  if (header.paymentMethod === 'cash' && !canCash) return 'Kassadan naqd to‘lash uchun kassa ruxsati kerak. Boshqa usulni tanlang.';
  if (header.paymentTerms !== 'partial') return '';
  const amount = tiyin(header.paidNowAmount);
  if (!(amount > 0)) return 'Hozir to‘langan summani kiriting.';
  if (!CURRENCIES.includes(header.paidNowCurrency)) return 'To‘langan summaning valyutasini tanlang.';
  const total = totals[header.paidNowCurrency] || 0;
  if (completing && amount > total) {
    return `Hozir to‘langan summa qabul summasidan ko‘p: ${moneyOf(amount, header.paidNowCurrency)}, qabul ${moneyOf(total, header.paidNowCurrency)}.`;
  }
  return '';
}

/** The supplier's balance once this intake is saved, as "123.45" strings per currency. */
export function balanceAfter(balances, header, totals) {
  const paid = paidNow(header, totals);
  const after = {};
  for (const currency of new Set([...Object.keys(balances || {}), ...Object.keys(totals), ...Object.keys(paid)])) {
    after[currency] = tiyin(balances?.[currency]) + (totals[currency] || 0) - (paid[currency] || 0);
  }
  return plain(after);
}

/** The money sentence of the «Saqlash» question; '' when the intake has no supplier or no known value. */
export function termsSentence(header, totals) {
  if (!header.supplierId || !Object.values(totals).some(value => value > 0)) return '';
  const all = amountsText(plain(totals));
  const paid = paidNow(header, totals);
  if (header.paymentTerms === 'paid') return `Naqdga: ${all} to‘lanadi (${methodLabel(header.paymentMethod)}), qarz yozilmaydi.`;
  if (header.paymentTerms === 'partial') {
    const left = Object.fromEntries(Object.entries(totals).map(([currency, value]) => [currency, Math.max(0, value - (paid[currency] || 0))]));
    return `Hozir ${amountsText(plain(paid))} to‘lanadi (${methodLabel(header.paymentMethod)}), nasiyaga ${amountsText(plain(left))} yoziladi.`;
  }
  return `Nasiyaga: ta’minotchiga qarzimiz ${all} ga oshadi.`;
}

