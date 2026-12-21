// Sale prices (F-13): the revaluation table's edits, the bulk tool (percent, markup over the last
// purchase price, an amount, one price), rounding, what is sent to the server, and the history's
// filters. Pure functions, so the page and the intake form share them and node --test checks them.
import { formatMoney, formatNumber } from './displayFormat.js';
import { rangeFileName } from './dateRange.js';

// The owner's sale prices (v2.2.0); the fourth, the "asl narx", is what the shop paid. Ulgurji 2
// is the cheapest and is shown only with "catalog.view_wholesale2" (`secret`).
export const PRICE_COLUMNS = [
  { field: 'price_recommended', label: 'Sotuv narxi', short: 'Sotuv narxi', history: 'recommended' },
  { field: 'price_partner', label: 'Ulgurji 1', short: 'Ulgurji 1', history: 'partner' },
  { field: 'price_min', label: 'Ulgurji 2', short: 'Ulgurji 2', history: 'min', secret: true },
];
export const PRICE_FIELDS = PRICE_COLUMNS.map(column => column.field);
export const WHOLESALE2_PERMISSION = 'catalog.view_wholesale2';

/** The price columns this person may see. */
export function priceColumns(showWholesale2) {
  return PRICE_COLUMNS.filter(column => showWholesale2 || !column.secret);
}
export const MAX_REVALUE_LINES = 500;

export const PRICE_TABS = [
  { key: 'revalue', slug: '', label: 'Qayta baholash' },
  { key: 'history', slug: 'tarix', label: 'Narx tarixi' },
];

export function priceTabOf(slug) {
  return PRICE_TABS.find(tab => tab.slug && tab.slug === slug) || PRICE_TABS[0];
}

export const SOURCES = [
  { value: '', label: 'Barcha manbalar' },
  { value: 'revaluation', label: 'Qayta baholash' },
  { value: 'edit', label: 'Tahrir' },
  { value: 'intake', label: 'Kirim' },
  { value: 'create', label: 'Yangi tovar' },
  { value: 'import', label: 'Fayldan yuklash' },
];

export const BULK_METHODS = [
  { value: 'percent', label: 'Foizga o‘zgartirish', hint: 'Masalan 10 — 10% qimmatroq, −5 — 5% arzonroq' },
  { value: 'markup', label: 'Asl narxga ustama', hint: 'Oxirgi asl (kirim) narxi + shuncha foiz' },
  { value: 'amount', label: 'Summaga o‘zgartirish', hint: 'Masalan 500 yoki −1000' },
  { value: 'exact', label: 'Bitta narx qo‘yish', hint: 'Tanlanganlarning hammasiga shu narx' },
];

export const ROUNDING = {
  UZS: [
    { value: '0', label: 'Yaxlitlamaslik' },
    { value: '100', label: '100 so‘mgacha' },
    { value: '500', label: '500 so‘mgacha' },
    { value: '1000', label: '1 000 so‘mgacha' },
  ],
  USD: [
    { value: '0', label: 'Yaxlitlamaslik' },
    { value: '0.1', label: '0,10 $ gacha' },
    { value: '1', label: '1 $ gacha' },
  ],
};

export function rowName(row) {
  const variant = row.variant_name && row.variant_name !== 'Standart' ? ` (${row.variant_name})` : '';
  return `${row.product_name}${variant}`;
}

/** "12 500,5" → "12500.5"; "" for anything that is not a plain number (a sign is allowed with `signed`). */
export function numberInput(text, { signed = false } = {}) {
  const value = String(text ?? '').replace(/[\s  ]+/g, '').replace(',', '.').replace('−', '-');
  const pattern = signed ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/;
  return pattern.test(value) ? value : '';
}

const cents = value => Math.round(Number(value) * 100);

/** Two amounts are the same price when they agree to the tiyin (cent). */
export function sameMoney(left, right) {
  if (left === null || left === undefined || left === '' || right === null || right === undefined || right === '') {
    return (left ?? '') === (right ?? '');
  }
  return cents(left) === cents(right);
}

/** 13500 → "13500", 12.5 → "12.50": what the server is sent. */
export function moneyValue(amountInCents) {
  const whole = Math.trunc(amountInCents / 100);
  const rest = Math.abs(amountInCents % 100);
  return rest ? `${whole}.${String(rest).padStart(2, '0')}` : String(whole);
}

/** How much the price is above the cost, in percent, to one decimal (as the server counts it). */
export function markupPercent(price, cost) {
  if (price === null || price === undefined || price === '' || cost === null || cost === undefined || cost === '') return null;
  const costCents = cents(cost);
  if (!(costCents > 0)) return null;
  const tenths = ((cents(price) - costCents) * 1000) / costCents;
  // Half away from zero, like Decimal ROUND_HALF_UP.
  return (Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10;
}

export function markupText(price, cost) {
  const value = markupPercent(price, cost);
  return value === null ? '' : `${value > 0 ? '+' : ''}${formatNumber(value, 1)}%`;
}

/** Up to the next multiple of `step` (0 keeps the amount). Works in cents, so 0.1 + 0.2 is never 0.30000000000000004. */
export function roundUp(amountInCents, step) {
  const stepCents = cents(step || 0);
  if (!(stepCents > 0)) return amountInCents;
  return Math.ceil(amountInCents / stepCents - 1e-9) * stepCents;
}

/**
 * The price a bulk rule gives one row, as cents; null when the rule cannot apply (a markup
 * without a purchase price) and NaN when the result would be below zero.
 * `current` is the price the field has now (an edit already typed counts).
 */
export function ruleCents(rule, { current, cost }) {
  const value = Number(numberInput(rule.value, { signed: rule.method !== 'exact' }));
  if (rule.value === '' || rule.value === undefined || !Number.isFinite(value)) return null;
  let amount;
  if (rule.method === 'percent') amount = (cents(current) * (100 + value)) / 100;
  else if (rule.method === 'markup') {
    if (cost === null || cost === undefined || cost === '' || !(cents(cost) > 0)) return null;
    amount = (cents(cost) * (100 + value)) / 100;
  } else if (rule.method === 'amount') amount = cents(current) + cents(value);
  else amount = cents(value);
  amount = Math.round(amount);
  if (amount < 0) return Number.NaN;
  return roundUp(amount, rule.step);
}

function edited(edits, row, field) {
  const edit = edits[row.id];
  return edit && edit.values[field] !== undefined ? edit.values[field] : row[field];
}

function rowSummary(row) {
  return {
    id: row.id,
    product_name: row.product_name,
    variant_name: row.variant_name,
    currency: row.currency,
    unit: row.unit,
    last_cost: row.last_cost ?? null,
    price_recommended: row.price_recommended,
    price_min: row.price_min,
    price_partner: row.price_partner,
  };
}

/**
 * The edits after typing `text` into one row's price. Typing the price it already has (or
 * clearing the box) drops that edit. `seen` keeps the price shown when the first edit was made:
 * the server refuses the save when someone changed it meanwhile.
 */
export function editPrice(edits, row, field, text) {
  const value = numberInput(text);
  const current = edits[row.id];
  const values = { ...(current?.values || {}) };
  const seen = { ...(current?.seen || {}) };
  if (value === '' || sameMoney(value, row[field])) {
    delete values[field];
    delete seen[field];
  } else {
    values[field] = value;
    if (seen[field] === undefined) seen[field] = row[field];
  }
  const next = { ...edits };
  if (!Object.keys(values).length) delete next[row.id];
  else next[row.id] = { row: rowSummary(row), values, seen, conflict: current?.conflict || false };
  return next;
}

/**
 * Apply a bulk rule to `rows` (the ticked ones). Returns the new edits, how many rows got a
 * different price, how many came out at the price they had, and the names of the rows the rule
 * could not price (no purchase price, below zero).
 */
export function applyRule(edits, rows, rule) {
  let next = edits;
  let changed = 0;
  let same = 0;
  const skipped = [];
  for (const row of rows) {
    const before = edited(edits, row, rule.field);
    const amount = ruleCents(rule, { current: before, cost: row.last_cost });
    if (amount === null || Number.isNaN(amount)) {
      skipped.push(rowName(row));
      continue;
    }
    next = editPrice(next, row, rule.field, moneyValue(amount));
    if (sameMoney(before, moneyValue(amount))) same += 1;
    else changed += 1;
  }
  return { edits: next, changed, same, skipped };
}

/** One row's prices with its edits: what the till will use after saving. */
export function effectivePrices(edits, row) {
  return Object.fromEntries(PRICE_FIELDS.map(field => [field, edited(edits, row, field)]));
}

/** Problems found before sending: a price that is not a number, too many rows. How the prices
 * relate (Ulgurji 2 below Ulgurji 1 below the Sotuv narxi) is the shop's own choice. */
export function editProblems(edits) {
  const problems = [];
  const entries = Object.values(edits);
  if (entries.length > MAX_REVALUE_LINES) {
    problems.push({ id: null, message: `Bir martada ko‘pi bilan ${MAX_REVALUE_LINES} ta tovar narxini saqlash mumkin. Hozir ${entries.length} ta.` });
  }
  for (const edit of entries) {
    const name = edit.row.variant_name && edit.row.variant_name !== 'Standart'
      ? `${edit.row.product_name} (${edit.row.variant_name})` : edit.row.product_name;
    const bad = Object.entries(edit.values).find(([, value]) => !Number.isFinite(Number(value)) || Number(value) < 0);
    if (bad) problems.push({ id: edit.row.id, message: `${name}: narx noto‘g‘ri yozilgan.` });
  }
  return problems;
}

/** The body of POST catalog/prices/revalue/. */
export function revaluePayload(edits, note = '') {
  return {
    lines: Object.values(edits).map(edit => ({
      variant_id: edit.row.id,
      ...edit.values,
      seen: Object.fromEntries(Object.keys(edit.values).map(field => [field, edit.seen[field]])),
    })),
    note: note.trim(),
  };
}

/**
 * After a 409: the products someone else changed take the prices the server has now (`current`,
 * by id) as what was seen, and are marked, so the person checks them and saves again. Other
 * edits stay as typed.
 */
export function markConflicts(edits, conflictIds, current = {}) {
  const ids = new Set((conflictIds || []).map(Number));
  const next = {};
  for (const [id, edit] of Object.entries(edits)) {
    if (!ids.has(Number(id))) { next[id] = edit; continue; }
    const latest = { ...edit.row, ...(current[id] || {}) };
    const seen = Object.fromEntries(Object.keys(edit.values).map(field => [field, latest[field]]));
    next[id] = { ...edit, row: latest, seen, conflict: true };
  }
  return next;
}


/** "12 500 UZS", "$1.50"; with `bare` a som amount drops its "UZS" (the row names its currency). */
export function priceText(value, currency, { bare = false } = {}) {
  if (value === null || value === undefined || value === '') return '—';
  if (bare && currency !== 'USD') return formatNumber(value);
  return formatMoney(value, currency);
}

/** "12 000 → 13 500" for a changed price, the price alone when it stayed, "—" for none. */
export function changeText(oldValue, newValue, currency, options = {}) {
  if (newValue === null || newValue === undefined) return '—';
  if (oldValue === null || oldValue === undefined || sameMoney(oldValue, newValue)) return priceText(newValue, currency, options);
  return `${priceText(oldValue, currency, options)} → ${priceText(newValue, currency, options)}`;
}

export function changeDirection(oldValue, newValue) {
  if (oldValue === null || oldValue === undefined || newValue === null || newValue === undefined) return 0;
  return Math.sign(cents(newValue) - cents(oldValue));
}

/** Query of the history list (and its Excel file). */
export function historyParams({ range, source, search, category, variant, batch }) {
  return {
    date_from: range?.dateFrom || undefined,
    date_to: range?.dateTo || undefined,
    source: source || undefined,
    search: search || undefined,
    category: category || undefined,
    variant: variant || undefined,
    batch: batch || undefined,
  };
}

export function historyFileName(range) {
  return rangeFileName('ilbi-narx-tarixi', range?.dateFrom || '', range?.dateTo || '');
}

/** Query of the revaluation table. */
export function tableParams({ currency, category, search, inStock }) {
  return {
    currency: currency || undefined,
    category: category || undefined,
    search: search || undefined,
    in_stock: inStock ? 'true' : undefined,
  };
}

/** The sale price an intake line suggests from its cost and a markup, rounded up. */
export function priceFromMarkup(cost, percent, step = 0) {
  const amount = ruleCents({ method: 'markup', value: String(percent), step }, { current: null, cost });
  return amount === null || Number.isNaN(amount) ? '' : moneyValue(amount);
}
