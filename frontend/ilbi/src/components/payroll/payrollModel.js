// Pure helpers for Xodimlar oyligi. The server sends money as "123.45" strings per currency and
// months as "2026-12"; sums here are done in tiyin so they never drift.

import { formatMoney, formatNumber } from '../../utils/displayFormat.js';

export const CURRENCIES = ['UZS', 'USD'];

export const METHODS = [
  { value: 'cash', label: 'Kassadan naqd' },
  { value: 'card', label: 'Karta' },
  { value: 'bank', label: 'Bank o‘tkazmasi' },
  { value: 'other', label: 'Boshqa' },
];

export const KINDS = {
  accrual: 'Oylik hisoblandi',
  bonus: 'Bonus',
  fine: 'Jarima / ushlab qolish',
  advance: 'Avans',
  payout: 'Oylik to‘landi',
  opening: 'Boshlang‘ich qoldiq',
  correction: 'Tuzatish',
};

export const KIND_FILTERS = [
  { value: 'all', label: 'Barcha yozuvlar' },
  { value: 'paid', label: 'Avans va oylik to‘lovlari' },
  { value: 'accrual', label: 'Hisoblangan oylik' },
  { value: 'bonus', label: 'Bonuslar' },
  { value: 'fine', label: 'Jarima va ushlab qolishlar' },
  { value: 'opening', label: 'Boshlang‘ich qoldiq' },
  { value: 'correction', label: 'Tuzatishlar' },
];

export const PERCENT_BASES = [
  { value: 'sales', label: 'O‘z savdosidan' },
  { value: 'profit', label: 'O‘z savdosining yalpi foydasidan' },
];

const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

const tiyin = value => Math.round(Number(value || 0) * 100);

/** "2026-12" → "Dekabr 2026". */
export function monthName(key) {
  const [year, month] = String(key || '').split('-').map(Number);
  return year && month ? `${MONTHS[month - 1]} ${year}` : '';
}

/** The month of a "2026-12-19" day key: "2026-12". */
export function monthOf(dayKey) {
  return String(dayKey || '').slice(0, 7);
}

/** The first day of the month after "2026-12-31" (or of "2026-12"): "2027-01-01". */
export function nextMonthStart(key) {
  const [year, month] = String(key || '').split('-').map(Number);
  if (!year || !month) return '';
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
}

/** Where a new term starts by default: this month's first day, or the first open day after
 * the closed months when they reach past it. */
export function defaultStart(todayKey, lockedUntil) {
  const first = `${monthOf(todayKey)}-01`;
  if (!lockedUntil) return first;
  const open = nextMonthStart(lockedUntil);
  return open > first ? open : first;
}

export function money(value, currency = 'UZS') {
  return formatMoney(Number(value || 0), currency);
}

/** Amount input: digits, one dot or comma, two decimals; null when the text is not a number yet. */
export function amountInput(text, { signed = false } = {}) {
  const value = String(text ?? '').replace(/\s+/g, '').replace(',', '.');
  return (signed ? /^-?\d*\.?\d{0,2}$/ : /^\d*\.?\d{0,2}$/).test(value) ? value : null;
}

export function percentInput(text) {
  const value = String(text ?? '').replace(/\s+/g, '').replace(',', '.');
  return /^\d{0,3}(\.\d{0,2})?$/.test(value) && Number(value || 0) <= 100 ? value : null;
}

/** What a term pays, in words: "oyiga 3 000 000, 2.5% savdodan UZS" (as the server says it). */
export function termText({ monthly_amount, daily_rate, percent, percent_base, currency = 'UZS' } = {}) {
  const parts = [];
  if (Number(monthly_amount) > 0) parts.push(`oyiga ${formatNumber(Number(monthly_amount), 0)}`);
  if (Number(daily_rate) > 0) parts.push(`kuniga ${formatNumber(Number(daily_rate), 0)}`);
  if (Number(percent) > 0) parts.push(`${Number(percent)}% ${percent_base === 'profit' ? 'yalpi foydadan' : 'savdodan'}`);
  return parts.length ? `${parts.join(', ')} ${currency}` : 'Oylik to‘xtatilgan';
}

/** Problems in the term form, keyed by the API field. */
export function termProblems(form, lockedUntil) {
  const problems = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.starts_on || '')) problems.starts_on = 'Sanani tanlang.';
  else if (lockedUntil && form.starts_on <= lockedUntil) problems.starts_on = `Yopilgan oylarga shart qo‘yib bo‘lmaydi: ${nextMonthStart(lockedUntil)} dan boshlang.`;
  const percent = Number(form.percent || 0);
  if (percent < 0 || percent > 100) problems.percent = 'Foiz 0 dan 100 gacha bo‘lsin.';
  return problems;
}

/** Problems in a money form (bonus, fine, advance, pay, correction). */
export function moneyProblems({ kind, amount, note, signed = false }) {
  const problems = {};
  const value = Number(amount);
  if (!amount || Number.isNaN(value) || (signed ? value === 0 : value <= 0)) {
    problems.amount = signed ? 'Summani kiriting (minus bilan: xodim qarzdor).' : 'Summani kiriting.';
  }
  if ((kind === 'fine' || kind === 'opening' || kind === 'correction') && String(note || '').trim().length < 3) {
    problems.note = 'Sababini yozing (kamida 3 ta belgi).';
  }
  return problems;
}

/** "Do‘kon qarzi" when the shop owes the person, "Xodim qarzi" when the person owes the shop. */
export function balanceWords(value) {
  const amount = tiyin(value);
  if (amount > 0) return 'Do‘kon xodimga qarz';
  if (amount < 0) return 'Xodim do‘konga qarz (ortiqcha avans)';
  return 'Hisob-kitob teng';
}

export function balanceTone(value) {
  const amount = tiyin(value);
  // Pay still to give is the normal state (amber); an overpaid advance needs a look (red).
  if (amount > 0) return 'var(--warning, #b45309)';
  if (amount < 0) return 'var(--danger, #b91c1c)';
  return 'var(--success, #047857)';
}

/** {UZS: "1.50"} → "1,50 UZS · 2 USD", zero left out; "0" when nothing is owed. */
export function balancesText(balances) {
  const parts = Object.entries(balances || {})
    .filter(([, value]) => tiyin(value) !== 0)
    .sort(([a], [b]) => (a === 'UZS' ? -1 : b === 'UZS' ? 1 : a.localeCompare(b)))
    .map(([currency, value]) => money(value, currency));
  return parts.length ? parts.join(' · ') : '0';
}

/** Can this month be closed now: open, next in order, and its last day has come. */
export function closeState(sheet) {
  if (!sheet || sheet.status !== 'open') return { can: false, why: '' };
  if (sheet.next_to_close && sheet.next_to_close !== sheet.month) {
    return { can: false, why: `Avval ${monthName(sheet.next_to_close)}ni yoping: oylar tartib bilan yopiladi.` };
  }
  if (sheet.today && sheet.can_close_from && sheet.today < sheet.can_close_from) {
    return { can: false, why: `Oyni ${sheet.can_close_from.split('-').reverse().join('.')} dan boshlab yopish mumkin.` };
  }
  return { can: true, why: '' };
}

/** Totals of one currency as summary cards' values. */
export function totalsOf(sheet, currency) {
  const totals = sheet?.totals?.[currency] || {};
  return {
    accrued: Number(totals.accrued || 0) + Number(totals.bonuses || 0) - Number(totals.fines || 0) + Number(totals.corrections || 0),
    paid: Number(totals.paid || 0),
    toPay: Number(totals.to_pay || 0),
    opening: Number(totals.opening || 0),
  };
}

/** The currencies a sheet has rows in, UZS first. */
export function sheetCurrencies(sheet) {
  const found = Object.keys(sheet?.totals || {});
  return found.length ? found.sort((a, b) => (a === 'UZS' ? -1 : b === 'UZS' ? 1 : a.localeCompare(b))) : ['UZS'];
}
