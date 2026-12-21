// «Tovar qabul qilish» (v2.2.1): the fast receiving sheet's pure helpers. The sheet is an intake
// document (documentModel.js) shown as one table: columns the person may see and chose in ⚙,
// markup (ustama) and margin (marja) against the purchase price, the header's markup rules and
// the lines a file import brings. Pure functions, so node --test checks them.
import { formatNumber } from '../../../utils/displayFormat.js';
import { numberInput, priceFromMarkup } from '../../../utils/prices.js';
import { decimalInput, lineFromVariant } from '../documents/documentModel.js';

export const RECEIVING_PATH = '/inventory/receiving';
export const receivingPath = id => (id ? `${RECEIVING_PATH}/${id}` : `${RECEIVING_PATH}/new`);

// The sale prices a line may set, with the header's markup rule for each. Ulgurji 2 is the
// owner's hidden price: only someone with catalog.view_wholesale2 is ever shown it.
export const SHEET_PRICES = [
  { field: 'price_min', label: 'Ulgurji 2', rule: 'min', secret: true },
  { field: 'price_partner', label: 'Ulgurji 1', rule: 'partner' },
  { field: 'price_recommended', label: 'Sotuv narxi', rule: 'sale' },
];

// ⚙ Sozlamalar: the columns a person may turn on or off; the choice is kept per person and shop.
// `needs` names what the column reveals: "cost" (the purchase price) or "wholesale2" (Ulgurji 2).
export const COLUMN_CHOICES = [
  { key: 'price_min', label: 'Ulgurji 2', group: 'main', default: true, needs: 'wholesale2' },
  { key: 'price_partner', label: 'Ulgurji 1', group: 'main', default: true },
  { key: 'markup', label: 'Ustama, %', group: 'main', default: true, needs: 'cost' },
  { key: 'margin', label: 'Marja, %', group: 'main', default: true, needs: 'cost' },
  { key: 'sku', label: 'SKU', group: 'extra', default: false },
  { key: 'article', label: 'Artikul', group: 'extra', default: false },
  { key: 'mxik', label: 'MXIK (IKPU) kodi', group: 'extra', default: false },
  { key: 'packs', label: 'Qadoq soni', group: 'extra', default: false },
  { key: 'batchCode', label: 'Partiya kodi', group: 'extra', default: false },
  { key: 'expiresOn', label: 'Yaroqlilik muddati', group: 'extra', default: false },
  { key: 'note', label: 'Izoh', group: 'extra', default: false },
];

/** The ⚙ choices this person may see at all: a column that would reveal a hidden price is not even listed. */
export function columnChoicesFor({ cost, wholesale2 }) {
  return COLUMN_CHOICES.filter(column => (column.needs === 'cost' ? cost : column.needs === 'wholesale2' ? wholesale2 : true));
}

export const columnsStorageKey = (userId, tenantId) => `ilbi_qabul_ustunlari:${userId || 'user'}:${tenantId || 'shop'}`;

/** Saved choices over the defaults; anything unknown or broken is ignored. */
export function readColumns(raw) {
  const chosen = Object.fromEntries(COLUMN_CHOICES.map(column => [column.key, column.default]));
  try {
    const saved = JSON.parse(raw || '{}');
    if (saved && typeof saved === 'object') {
      for (const column of COLUMN_CHOICES) if (typeof saved[column.key] === 'boolean') chosen[column.key] = saved[column.key];
    }
  } catch { /* the defaults stand */ }
  return chosen;
}

const cents = value => Math.round(Number(value) * 100);
const isSet = value => value !== null && value !== undefined && value !== '';

/** Two decimals, half away from zero (as Decimal ROUND_HALF_UP). */
function hundredths(numerator, denominator) {
  const scaled = (numerator * 10000) / denominator;
  return (Math.sign(scaled) * Math.round(Math.abs(scaled))) / 100;
}

/** Ustama: how much the price is above the purchase price, in percent of the purchase price. */
export function markupOf(price, cost) {
  if (!isSet(price) || !isSet(cost) || !(cents(cost) > 0)) return null;
  return hundredths(cents(price) - cents(cost), cents(cost));
}

/** Marja: how much of the price is profit, in percent of the price (never above 100). */
export function marginOf(price, cost) {
  if (!isSet(price) || !isSet(cost) || !(cents(price) > 0)) return null;
  return hundredths(cents(price) - cents(cost), cents(price));
}

export function percentText(value) {
  return value === null || value === undefined ? '—' : formatNumber(value, 2);
}

/** What a line's goods sell at for one price: its new price, otherwise the product's current one. */
export function effectivePrice(line, field) {
  const typed = line.newPrices?.[field] ?? '';
  if (typed !== '') return typed;
  return line.currentPrices?.[field] ?? null;
}

/** A new sheet line: every price is still the header rule's to fill until typed by hand. */
export function sheetLine(line) {
  return { ...line, auto: { price_min: true, price_partner: true, price_recommended: true }, markupText: null };
}

/** Without the right to see it, Ulgurji 2 is not kept on a line at all, not even the server's "0.00". */
function withoutHiddenPrice(line, wholesale2) {
  if (wholesale2) return line;
  return {
    ...line,
    currentPrices: { ...line.currentPrices, price_min: null },
    newPrices: { ...line.newPrices, price_min: '' },
  };
}

/** A product picked, scanned or just created, as a new sheet line. */
export function sheetLineFromVariant(variant, { wholesale2 = false } = {}) {
  const line = sheetLine(lineFromVariant(variant, 'intake'));
  return withoutHiddenPrice({ ...line, mxik: variant.mxik || '', article: variant.card?.article || '' }, wholesale2);
}

/** A saved line: a price it already carries was typed, so the header rule leaves it alone. */
export function savedSheetLine(line, raw = {}, { wholesale2 = false } = {}) {
  const auto = Object.fromEntries(SHEET_PRICES.map(({ field }) => [field, !isSet(line.newPrices?.[field])]));
  return withoutHiddenPrice({ ...line, auto, markupText: null, mxik: raw.mxik || '', article: '' }, wholesale2);
}

/** The rounding step for a line: the header's steps are in so‘m, a dollar line is not rounded. */
export function stepFor(line, step) {
  return (line.currency || 'UZS') === 'UZS' ? step : '0';
}

/**
 * The header's markup rules on one line: each price still left to the rule becomes purchase
 * price + percent (rounded up to the step); with no rule or no purchase price it is left empty,
 * so the product keeps its own price.
 */
export function withRules(line, rules, { wholesale2 = false } = {}) {
  let changed = false;
  const prices = { ...line.newPrices };
  for (const { field, rule, secret } of SHEET_PRICES) {
    if (!line.auto?.[field] || (secret && !wholesale2)) continue;
    const percent = numberInput(rules?.[rule] ?? '', { signed: true });
    const ready = percent !== '' && percent !== '-' && Number.isFinite(Number(percent));
    const next = ready && isSet(line.costPrice) ? priceFromMarkup(line.costPrice, percent, stepFor(line, rules.step)) : '';
    if ((prices[field] ?? '') !== next) { prices[field] = next; changed = true; }
  }
  return changed ? { ...line, newPrices: prices } : line;
}

/** A typed ustama gives the sale price: purchase price + percent, rounded like the header says. */
export function withTypedMarkup(line, text, step) {
  const typed = numberInput(text, { signed: true });
  const next = { ...line, markupText: text };
  if (typed === '' || typed === '-' || !Number.isFinite(Number(typed)) || !isSet(line.costPrice)) return next;
  const price = priceFromMarkup(line.costPrice, typed, stepFor(line, step));
  if (price === '') return next;
  return {
    ...next,
    newPrices: { ...line.newPrices, price_recommended: price },
    auto: { ...line.auto, price_recommended: false },
  };
}

/** A price typed by hand is the person's: the header rule no longer changes it. */
export function withTypedPrice(line, field, value) {
  return {
    ...line,
    newPrices: { ...line.newPrices, [field]: decimalInput(value) },
    auto: { ...line.auto, [field]: false },
    markupText: field === 'price_recommended' ? null : line.markupText,
  };
}

/** A line read from an import file: the product, its quantity and whatever the file set. */
export function lineFromImport(item, { wholesale2 = false } = {}) {
  const base = sheetLineFromVariant(item.variant, { wholesale2 });
  const line = {
    ...base,
    quantity: decimalInput(item.quantity) || '1',
    costPrice: isSet(item.cost_price) ? decimalInput(item.cost_price) : base.costPrice,
    batchCode: item.batch_code || '',
    expiresOn: item.expires_on || '',
    note: item.note || '',
  };
  for (const { field, secret } of SHEET_PRICES) {
    if (secret && !wholesale2) continue;
    if (isSet(item[field])) {
      line.newPrices = { ...line.newPrices, [field]: decimalInput(item[field]) };
      line.auto = { ...line.auto, [field]: false };
    }
  }
  return line;
}

/** Umumiy miqdori: every line's quantity added up, in thousandths so it never drifts. */
export function quantityTotal(lines) {
  return lines.reduce((total, line) => total + Math.round(Number(line.quantity || 0) * 1000), 0) / 1000;
}

/** The checkbox column's state for the header box. */
export function selectionState(lines, selected) {
  const count = lines.filter(line => selected.has(line.key)).length;
  return { all: lines.length > 0 && count === lines.length, some: count > 0 && count < lines.length, count };
}
