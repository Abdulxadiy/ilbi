/**
 * A receipt split between cash, card and credit at the till (F-04).
 *
 * The cashier types any of the three parts; they must add up to the receipt's total to
 * the tiyin, as the server checks. Money is counted in whole tiyin, so 0.1 + 0.2 never
 * drifts.
 */
import { PAYMENT_KINDS } from './paymentLabels.js';

export const EMPTY_PARTS = Object.freeze({ cash: '', card: '', debt: '' });
const LABELS = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya' };

function tiyin(value) {
  return Math.round(Number(value) * 100);
}

function text(tiyins) {
  const sign = tiyins < 0 ? '-' : '';
  const whole = Math.abs(tiyins);
  const sum = Math.floor(whole / 100);
  const rest = whole % 100;
  return `${sign}${sum}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

function readPart(raw) {
  const value = String(raw ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  if (value === '') return { tiyin: 0 };
  if (!/^\d+(\.\d{0,2})?$/.test(value)) return { error: 'musbat son, ko‘pi bilan 2 xona kasr' };
  return { tiyin: tiyin(value) };
}

/**
 * What the typed parts mean for a receipt of `total` so‘m:
 * `{ parts, paid, left, debt, kinds, problem, payload }`. `left` is in so‘m (negative when
 * too much was typed); `payload` is what the server takes in `payments`, or null.
 */
export function mixedPaymentPlan(parts, total) {
  const totalTiyin = tiyin(total || 0);
  const read = {};
  for (const kind of PAYMENT_KINDS) {
    const part = readPart(parts?.[kind]);
    if (part.error) {
      return { parts: {}, paid: 0, left: totalTiyin / 100, debt: 0, kinds: 0, payload: null,
        problem: `${LABELS[kind]} summasi: ${part.error}.` };
    }
    read[kind] = part.tiyin;
  }
  const paid = PAYMENT_KINDS.reduce((sum, kind) => sum + read[kind], 0);
  const left = totalTiyin - paid;
  const kinds = PAYMENT_KINDS.filter((kind) => read[kind] > 0);
  let problem = null;
  if (!kinds.length) problem = 'Naqd, karta yoki nasiya summasini kiriting.';
  else if (left > 0) problem = `Yana ${text(left)} so‘m taqsimlanishi kerak.`;
  else if (left < 0) problem = `Qismlar chekdan ${text(-left)} so‘m ko‘p.`;
  return {
    parts: Object.fromEntries(PAYMENT_KINDS.map((kind) => [kind, read[kind] / 100])),
    paid: paid / 100,
    left: left / 100,
    debt: read.debt / 100,
    kinds: kinds.length,
    problem,
    payload: problem ? null : Object.fromEntries(kinds.map((kind) => [kind, text(read[kind])])),
  };
}

/** The parts with `kind` set to whatever the other two leave of the total (never below 0). */
export function fillRemainder(parts, total, kind) {
  const others = PAYMENT_KINDS.filter((other) => other !== kind)
    .reduce((sum, other) => sum + (readPart(parts?.[other]).tiyin || 0), 0);
  const rest = Math.max(0, tiyin(total || 0) - others);
  return { ...EMPTY_PARTS, ...parts, [kind]: rest ? text(rest) : '' };
}
