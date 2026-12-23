/**
 * A receipt split between cash, card, credit and bonus points at the till (F-04, F-10).
 *
 * The cashier types any of the parts; they must add up to the receipt's total to the
 * tiyin, as the server checks. Money is counted in whole tiyin, so 0.1 + 0.2 never
 * drifts. The bonus part is capped by what the customer has and by the share the shop
 * allows (`maxBonus`); the server checks that again.
 */
import { PAYMENT_PART_KINDS } from './paymentLabels.js';

export const EMPTY_PARTS = Object.freeze({ cash: '', card: '', debt: '', bonus: '' });
const LABELS = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya', bonus: 'Bonus' };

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
 * What the typed parts mean for a receipt of `total` (`unit` names its money: "so‘m" or "$"):
 * `{ parts, paid, left, debt, bonus, kinds, problem, payload }`. `left` is negative when
 * too much was typed; `payload` is what the server takes in `payments`,
 * or null. `maxBonus` is the most the customer may pay with points (0: none).
 */
export function mixedPaymentPlan(parts, total, maxBonus = 0, unit = 'so‘m') {
  const totalTiyin = tiyin(total || 0);
  const read = {};
  for (const kind of PAYMENT_PART_KINDS) {
    const part = readPart(parts?.[kind]);
    if (part.error) {
      return { parts: {}, paid: 0, left: totalTiyin / 100, debt: 0, bonus: 0, kinds: 0, payload: null,
        problem: `${LABELS[kind]} summasi: ${part.error}.` };
    }
    read[kind] = part.tiyin;
  }
  const paid = PAYMENT_PART_KINDS.reduce((sum, kind) => sum + read[kind], 0);
  const left = totalTiyin - paid;
  const kinds = PAYMENT_PART_KINDS.filter((kind) => read[kind] > 0);
  const allowed = tiyin(maxBonus || 0);
  let problem = null;
  if (!kinds.length) problem = 'Naqd, karta, nasiya yoki bonus summasini kiriting.';
  else if (read.bonus > allowed) {
    problem = allowed > 0
      ? `Bonus ko‘pi bilan ${text(allowed)} so‘m ishlatiladi.`
      : 'Bu chekda bonus ball ishlatilmaydi.';
  } else if (left > 0) problem = `Yana ${text(left)} ${unit} taqsimlanishi kerak.`;
  else if (left < 0) problem = `Qismlar chekdan ${text(-left)} ${unit} ko‘p.`;
  return {
    parts: Object.fromEntries(PAYMENT_PART_KINDS.map((kind) => [kind, read[kind] / 100])),
    paid: paid / 100,
    left: left / 100,
    debt: read.debt / 100,
    bonus: read.bonus / 100,
    kinds: kinds.length,
    problem,
    payload: problem ? null : Object.fromEntries(kinds.map((kind) => [kind, text(read[kind])])),
  };
}

/**
 * The parts with `kind` set to whatever the others leave of the total (never below 0).
 * The bonus part also stays within `maxBonus`.
 */
export function fillRemainder(parts, total, kind, maxBonus = 0) {
  const others = PAYMENT_PART_KINDS.filter((other) => other !== kind)
    .reduce((sum, other) => sum + (readPart(parts?.[other]).tiyin || 0), 0);
  let rest = Math.max(0, tiyin(total || 0) - others);
  if (kind === 'bonus') rest = Math.min(rest, Math.max(0, tiyin(maxBonus || 0)));
  return { ...EMPTY_PARTS, ...parts, [kind]: rest ? text(rest) : '' };
}
