// Pure helpers for warehouse documents: labels, editor lines, payloads and totals.
// Money is summed in tiyin and quantities in thousandths, so totals never drift.

import { formatMoney } from '../../../utils/displayFormat.js';

export const KINDS = {
  intake: {
    label: 'Kirim',
    title: 'Kirim hujjati',
    newLabel: 'Yangi kirim',
    permission: 'inventory.add_stock_intake',
  },
  supplier_return: {
    label: 'Ta’minotchiga qaytarish',
    title: 'Ta’minotchiga qaytarish hujjati',
    newLabel: 'Yangi qaytarish',
    permission: 'inventory.adjust_stock',
  },
  write_off: {
    label: 'Hisobdan chiqarish',
    title: 'Hisobdan chiqarish dalolatnomasi',
    newLabel: 'Yangi hisobdan chiqarish',
    permission: 'inventory.adjust_stock',
  },
  // Counted on its own page (several people at once), not in the line editor.
  stocktake: {
    label: 'Inventarizatsiya',
    title: 'Inventarizatsiya dalolatnomasi',
    newLabel: 'Yangi inventarizatsiya',
    permission: 'inventory.adjust_stock',
    path: '/inventory/stocktakes',
  },
};

/** Where a document of this kind opens: a stocktake on its own page, others in the editor. */
export function documentPath(kind, id) {
  const base = KINDS[kind]?.path;
  if (base) return id ? `${base}/${id}` : `${base}/new`;
  return id ? `/inventory/documents/${id}` : `/inventory/documents/new/${kind}`;
}

export const STATUSES = {
  draft: { label: 'Qoralama', color: '#b45309', background: 'rgba(245, 158, 11, 0.14)' },
  completed: { label: 'Yakunlangan', color: '#047857', background: 'rgba(16, 185, 129, 0.14)' },
  cancelled: { label: 'Bekor qilingan', color: '#6b7280', background: 'rgba(107, 114, 128, 0.14)' },
};

export const REASONS = [
  { value: 'damaged', label: 'Buzilgan, singan' },
  { value: 'expired', label: 'Muddati o‘tgan' },
  { value: 'lost', label: 'Yo‘qolgan' },
  { value: 'internal_use', label: 'Do‘kon ehtiyoji' },
  { value: 'other', label: 'Boshqa' },
];

export const MAX_LINES = 500;

let sequence = 0;
const nextKey = () => `line-${Date.now().toString(36)}-${(sequence += 1)}`;

/** "1 234,5" → "1234.5"; anything that is not a plain non-negative number → "". */
export function decimalInput(text) {
  const value = String(text ?? '').replace(/\s+/g, '').replace(',', '.');
  return /^\d*\.?\d*$/.test(value) ? value : '';
}

const thousandths = value => Math.round(Number(value || 0) * 1000);
const tiyin = value => Math.round(Number(value || 0) * 100);
const fromTiyin = amount => (amount / 100).toFixed(2);

export function lineFromVariant(variant, kind) {
  return {
    key: nextKey(),
    variantId: variant.id,
    productName: variant.product_name || variant.productName || '',
    variantName: variant.name || variant.variant_name || '',
    sku: variant.sku || '',
    barcode: variant.barcode || '',
    unit: variant.unit || 'dona',
    currency: variant.currency || 'UZS',
    stockQuantity: variant.stock_quantity ?? null,
    salePrice: variant.price_recommended ?? null,
    quantity: '1',
    costPrice: kind === 'intake' && variant.last_cost_price != null ? String(variant.last_cost_price) : '',
    estimatedCost: kind !== 'intake' && variant.last_cost_price != null ? String(variant.last_cost_price) : '',
    batchCode: '',
    expiresOn: '',
    batchId: '',
    reason: kind === 'write_off' ? 'damaged' : '',
    note: '',
  };
}

export function lineFromServer(line) {
  return {
    key: nextKey(),
    id: line.id,
    batchLabel: line.batch_label || '',
    costHidden: line.cost_price === undefined,
    variantId: line.product_variant,
    productName: line.product_name,
    variantName: line.variant_name,
    sku: line.sku || '',
    barcode: line.barcode || '',
    unit: line.unit,
    currency: line.currency,
    stockQuantity: line.stock_quantity ?? null,
    salePrice: line.sale_price ?? null,
    quantity: String(Number(line.quantity)),
    costPrice: line.cost_price != null ? String(Number(line.cost_price)) : '',
    estimatedCost: '',
    batchCode: line.batch_code || '',
    expiresOn: line.expires_on || '',
    batchId: line.batch ? String(line.batch) : '',
    reason: line.reason || '',
    note: line.note || '',
  };
}

/** A line without its own batch, lot code or expiry: the one a repeated scan adds to. */
export function isPlainLineOf(line, variantId) {
  return line.variantId === variantId && !line.batchCode && !line.expiresOn && !line.batchId;
}

/**
 * Scanning the same product again adds one to its plain line instead of a new row.
 * `fresh` is the row to append otherwise; made outside, it keeps a state updater pure.
 */
export function addVariant(lines, variant, kind, fresh = null) {
  const index = lines.findIndex(line => isPlainLineOf(line, variant.id));
  if (index >= 0) {
    const next = [...lines];
    const current = next[index];
    const quantity = (thousandths(current.quantity) + 1000) / 1000;
    next[index] = { ...current, quantity: String(quantity) };
    return { lines: next, key: current.key, added: false };
  }
  const line = fresh || lineFromVariant(variant, kind);
  return { lines: [...lines, line], key: line.key, added: true };
}

/** The last purchase price fills a new intake line (unless typed already) and estimates an outgoing one. */
export function withLastCost(lines, key, lastCost, kind) {
  if (lastCost == null || lastCost === '') return lines;
  return lines.map(line => {
    if (line.key !== key) return line;
    if (kind === 'intake') return line.costPrice === '' ? { ...line, costPrice: String(Number(lastCost)) } : line;
    return { ...line, estimatedCost: String(lastCost) };
  });
}

export function linePayload(line, kind) {
  const payload = {
    product_variant_id: line.variantId,
    quantity: line.quantity,
    note: line.note.trim(),
  };
  if (line.id) payload.id = line.id;
  if (kind === 'intake') {
    // A price this user cannot see stays as saved unless they type a new one.
    if (!line.costHidden || line.costPrice !== '') payload.cost_price = line.costPrice === '' ? null : line.costPrice;
    payload.batch_code = line.batchCode.trim();
    payload.expires_on = line.expiresOn || null;
  } else {
    payload.batch_id = line.batchId ? Number(line.batchId) : null;
    if (kind === 'write_off') payload.reason = line.reason || 'other';
  }
  return payload;
}

/** Problems the server would refuse anyway, found before a round trip. */
export function lineProblems(lines, kind, { completing = false } = {}) {
  const problems = [];
  if (lines.length > MAX_LINES) problems.push({ key: null, message: `Bitta hujjatda ko‘pi bilan ${MAX_LINES} ta qator bo‘lishi mumkin.` });
  if (completing && !lines.length) problems.push({ key: null, message: 'Hujjatga kamida bitta tovar qo‘shing.' });
  lines.forEach((line, index) => {
    const label = `${index + 1}-qator (${line.productName})`;
    const quantity = Number(line.quantity);
    if (!line.quantity || !(quantity > 0)) problems.push({ key: line.key, field: 'quantity', message: `${label}: miqdorni kiriting.` });
    else if ((line.unit || 'dona') === 'dona' && thousandths(line.quantity) % 1000 !== 0) {
      problems.push({ key: line.key, field: 'quantity', message: `${label}: “dona” tovar miqdori butun son bo‘lishi kerak.` });
    }
    if (kind === 'intake' && completing && line.costPrice === '' && !line.costHidden) {
      problems.push({ key: line.key, field: 'costPrice', message: `${label}: kirim narxini kiriting.` });
    }
  });
  return problems;
}

export function lineCost(line, kind) {
  const cost = kind === 'intake' ? line.costPrice : (line.costPrice || line.estimatedCost);
  if (cost === '' || cost == null) return null;
  return tiyin(cost);
}

export function lineCostTotal(line, kind) {
  const cost = lineCost(line, kind);
  if (cost == null) return null;
  return Math.round((thousandths(line.quantity) * cost) / 1000);
}

/** Totals per currency, in tiyin. */
export function editorTotals(lines, kind) {
  const cost = {};
  const sale = {};
  let costKnown = true;
  let saleKnown = true;
  for (const line of lines) {
    const currency = line.currency || 'UZS';
    const lineTotal = lineCostTotal(line, kind);
    if (lineTotal == null) costKnown = false;
    else cost[currency] = (cost[currency] || 0) + lineTotal;
    if (line.salePrice == null) saleKnown = false;
    else sale[currency] = (sale[currency] || 0) + Math.round((thousandths(line.quantity) * tiyin(line.salePrice)) / 1000);
  }
  // Like the server: a profit only when every line has both prices.
  const profit = kind === 'intake' && costKnown && saleKnown && lines.length
    ? Object.fromEntries(Object.keys(sale).map(currency => [currency, sale[currency] - (cost[currency] || 0)]))
    : null;
  return { cost, sale, profit, costKnown };
}

export function moneyText(amountInTiyin, currency) {
  return formatMoney(Number(fromTiyin(amountInTiyin)), currency || 'UZS');
}

export function serverTotalsText(totals) {
  const entries = Object.entries(totals || {});
  if (!entries.length) return '—';
  return entries.map(([currency, amount]) => moneyText(tiyin(amount), currency)).join(' · ');
}

export function totalsText(totals) {
  const entries = Object.entries(totals || {});
  if (!entries.length) return '—';
  return entries.map(([currency, amount]) => moneyText(amount, currency)).join(' · ');
}

export function editorSnapshot(header, lines, kind) {
  return JSON.stringify({ header, lines: lines.map(line => linePayload(line, kind)) });
}
