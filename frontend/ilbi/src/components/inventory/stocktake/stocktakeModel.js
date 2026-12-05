// Pure helpers for stocktakes ("inventarizatsiya"): filters, differences, money and
// the counted quantity a user types. Quantities are compared in thousandths.

import { formatMoney, formatNumber } from '../../../utils/displayFormat.js';

export const DIFFERENCE_FILTERS = [
  { value: 'all', label: 'Barcha sanalganlar' },
  { value: 'shortage', label: 'Kamomad' },
  { value: 'surplus', label: 'Ortiqcha' },
  { value: 'equal', label: 'Mos kelgan' },
  { value: 'changed', label: 'Sanalgandan keyin o‘zgargan' },
];

export const ORDERINGS = [
  { value: 'recent', label: 'Oxirgi sanalgan yuqorida' },
  { value: 'name', label: 'Nomi bo‘yicha' },
  { value: 'position', label: 'Sanash tartibida' },
];

export const SCOPES = [
  { value: 'all', label: 'Barcha tovarlar' },
  { value: 'category', label: 'Bitta kategoriya (ichki kategoriyalari bilan)' },
  { value: 'supplier', label: 'Bitta ta’minotchidan qolgan tovarlar' },
];

export const PAGE_SIZE = 50;
// The server writes up to this many corrections at once; more go to a background worker.
export const SYNC_COMPLETE_LIMIT = 300;

const thousandths = value => Math.round(Number(value || 0) * 1000);

export function quantityText(value, unit = '') {
  return `${formatNumber(value || 0, 3)}${unit ? ` ${unit}` : ''}`;
}

/** "+2", "-0,25" or "0". */
export function differenceText(value) {
  const amount = thousandths(value);
  if (!amount) return '0';
  return `${amount > 0 ? '+' : ''}${formatNumber(amount / 1000, 3)}`;
}

export function differenceTone(value) {
  const amount = thousandths(value);
  if (amount < 0) return 'shortage';
  return amount > 0 ? 'surplus' : 'equal';
}

export const TONE_COLORS = {
  shortage: '#b91c1c',
  surplus: '#047857',
  equal: 'var(--text-secondary)',
  changed: '#b45309',
};

/** {"UZS": "-15500.00"} → "-15 500 UZS"; nothing → "—". */
export function moneyMapText(map) {
  const entries = Object.entries(map || {}).filter(([, amount]) => Number(amount) !== 0);
  if (!entries.length) return '—';
  return entries.map(([currency, amount]) => formatMoney(Number(amount), currency)).join(' · ');
}

/** What the stocktake covers, with the supplier's name only for those who may see it. */
export function scopeText(document) {
  if (document?.scope_supplier_name) return `Ta’minotchi: ${document.scope_supplier_name}`;
  return document?.scope_label || 'Barcha tovarlar';
}

/**
 * A typed count: a plain non-negative number with at most three decimals, and a
 * whole number for goods counted in pieces. Returns { value } or { error }.
 */
export function parseCount(text, unit = 'dona') {
  const value = String(text ?? '').replace(/\s+/g, '').replace(',', '.');
  if (value === '') return { error: 'Sanalgan miqdorni kiriting.' };
  if (!/^\d+(\.\d{1,3})?$/.test(value)) return { error: 'Miqdor 0 yoki musbat son bo‘lsin (ko‘pi bilan 3 ta kasr xonasi).' };
  if (unit === 'dona' && thousandths(value) % 1000 !== 0) return { error: '“Dona” tovar soni butun bo‘lishi kerak.' };
  if (Number(value) > 99999999.999) return { error: 'Miqdor juda katta.' };
  return { value };
}

/** Query parameters for a page of counted lines; only what differs from the defaults. */
export function countsQuery({ page = 1, search = '', difference = 'all', ordering = 'recent', mine = false, pageSize = PAGE_SIZE }) {
  const query = { page, page_size: pageSize };
  if (search.trim()) query.search = search.trim();
  if (difference !== 'all') query.difference = difference;
  if (ordering !== 'recent') query.ordering = ordering;
  if (mine) query.mine = 'true';
  return query;
}

/** The new stocktake's body from the chosen part of the shop. */
export function createPayload({ scope = 'all', categoryId = '', supplierId = '', note = '' }) {
  const body = { kind: 'stocktake', note: note.trim() };
  if (scope === 'category' && categoryId) body.scope_category_id = Number(categoryId);
  if (scope === 'supplier' && supplierId) body.scope_supplier_id = Number(supplierId);
  return body;
}

/** The import result in one sentence. */
export function importResultText({ added = 0, updated = 0 }) {
  const parts = [];
  if (added) parts.push(`${added} ta yangi tovar`);
  if (updated) parts.push(`${updated} ta tovarning soni yangilandi`);
  return parts.length ? `Fayldan yozildi: ${parts.join(', ')}.` : 'Fayldan yangi narsa yozilmadi.';
}

/** Rough minutes a background completion of `differences` corrections may take. */
export function completionMinutes(differences) {
  return Math.max(1, Math.ceil((Number(differences) || 0) / 1500));
}

/**
 * A fresh operation key (a v4 UUID, which the server requires) so a scan sent again
 * after a lost answer is counted once. Works on plain http too, where randomUUID is missing.
 */
export function newOperationKey(cryptoApi = globalThis.crypto) {
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Categories as select options in tree order, children indented under their parent. */
export function categoryOptions(categories = []) {
  const rows = Array.isArray(categories) ? categories : [];
  const known = new Set(rows.map(row => row.id));
  const children = new Map();
  rows.forEach(row => {
    const parent = known.has(row.parent) ? row.parent : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  });
  const byName = (left, right) => String(left.name).localeCompare(String(right.name), 'uz');
  const options = [];
  const seen = new Set();
  const walk = (parent, depth) => {
    (children.get(parent) || []).sort(byName).forEach(row => {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      options.push({ value: String(row.id), label: `${'\u00a0\u00a0'.repeat(depth)}${depth ? '└ ' : ''}${row.name}` });
      walk(row.id, depth + 1);
    });
  };
  walk(null, 0);
  return options;
}
