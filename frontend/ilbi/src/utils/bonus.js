/**
 * Customer bonus points at the till and on the receipt (F-10).
 *
 * The server owns the points: it says what a customer has, how much of a receipt they may
 * cover and what the receipt earns. The till only has to keep the cashier from typing more
 * than that, and show what happened. Points are paid with as a part of the payment beside
 * cash, card and credit (see mixedPayment.js), so a receipt that uses them is "mixed".
 */

const CENT = 100;

function tiyin(value) {
  return Math.round((Number(value) || 0) * CENT);
}

function money(tiyins) {
  return tiyins / CENT;
}

/** A figure from the server as a number (0 for anything that does not read). */
export function amount(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * The customer's bonus card as the till reads it: `{ found, name, phone, balance,
 * spendable, earns, percent, ruleName, canUse, rulesRunning }`.
 */
export function bonusState(answer) {
  if (!answer || typeof answer !== 'object') {
    return { found: false, balance: 0, spendable: 0, earns: 0, canUse: false, rulesRunning: 0 };
  }
  return {
    found: Boolean(answer.found ?? answer.counterparty),
    counterparty: answer.counterparty ?? null,
    name: String(answer.name || ''),
    phone: String(answer.phone_number || ''),
    balance: amount(answer.balance),
    spendable: amount(answer.spendable),
    earns: amount(answer.earns),
    percent: answer.earns_percent == null ? null : amount(answer.earns_percent),
    ruleName: String(answer.earns_rule || ''),
    canUse: Boolean(answer.can_use),
    rulesRunning: Number(answer.rules_running) || 0,
  };
}

/**
 * The most of a receipt of `total` the customer may pay with points: never more than the
 * balance, never more than the share the shop allows. The server answers the same, and
 * checks it again when the sale is sent.
 */
export function spendableBonus(balance, total, maxPercent) {
  const left = tiyin(balance);
  if (left <= 0) return 0;
  const percent = maxPercent == null ? 100 : Number(maxPercent);
  const share = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 100;
  const cap = Math.floor((tiyin(total) * share) / 100);
  return money(Math.min(left, cap));
}

/** What a receipt of `total` earns at `percent` when `spent` of it was paid with points. */
export function earnedBonus(total, spent, percent) {
  const rate = Number(percent);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const base = tiyin(total) - tiyin(spent);
  if (base <= 0) return 0;
  return money(Math.round((base * rate) / 100));
}

/**
 * A receipt's bonus as the server saved it, or null: `{ spent, earned, balanceAfter,
 * percent, ruleName }`. Both figures are already in the receipt's own JSON, so an old
 * receipt prints the same way for ever.
 */
export function saleBonus(sale) {
  const saved = sale?.bonus;
  if (!saved || typeof saved !== 'object') return null;
  const spent = amount(saved.spent);
  const earned = amount(saved.earned);
  if (spent <= 0 && earned <= 0) return null;
  return {
    spent,
    earned,
    balanceAfter: amount(saved.balance_after),
    percent: saved.percent == null ? null : amount(saved.percent),
    ruleName: String(saved.rule_name || ''),
  };
}

/** What a shop's bonus tier says, for the rules page: "50 000 dan 200 000 gacha — 2%". */
export function ruleText(rule) {
  return String(rule?.text || '');
}

const NUMBER = /^\d+(\.\d{0,2})?$/;

function readNumber(raw) {
  const value = String(raw ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  if (value === '') return { empty: true };
  if (!NUMBER.test(value)) return { error: 'musbat son, ko‘pi bilan 2 xona kasr' };
  return { value: Number(value) };
}

/**
 * A bonus tier typed by the shop, ready for the server, or the first thing that is wrong:
 * `{ payload }` or `{ error }`.
 */
export function ruleFormCheck(form) {
  const name = String(form?.name || '').trim();
  if (!name) return { error: 'Qoida nomini yozing.' };
  if (name.length > 120) return { error: 'Qoida nomi 120 belgidan oshmasin.' };
  const percent = readNumber(form?.percent);
  if (percent.error || percent.empty) return { error: 'Bonus foizini yozing (0 dan katta, 100 dan oshmasin).' };
  if (percent.value <= 0 || percent.value > 100) return { error: 'Bonus foizi 0 dan katta va 100 dan oshmasin.' };
  const low = readNumber(form?.min_total);
  const high = readNumber(form?.max_total);
  for (const [field, what] of [[low, 'Eng kam chek summasi'], [high, 'Eng katta chek summasi']]) {
    if (field.error) return { error: `${what}: ${field.error}.` };
    if (!field.empty && field.value <= 0) return { error: `${what} 0 dan katta bo‘lsin yoki bo‘sh qoldiring.` };
  }
  if (!low.empty && !high.empty && high.value < low.value) {
    return { error: 'Eng katta chek summasi eng kam summadan kichik bo‘lmasin.' };
  }
  return {
    payload: {
      name,
      percent: String(percent.value),
      min_total: low.empty ? null : String(low.value),
      max_total: high.empty ? null : String(high.value),
      is_active: form?.is_active !== false,
    },
  };
}

/** The digits of a phone as the till sends them to look a customer up (last 9). */
export function phoneQuery(raw) {
  return String(raw || '').replace(/\D/g, '').slice(-9);
}
