// The promotions page (F-11): the form's rules and the list's words. The server checks the same
// rules again (apps/sales/services/promotion_service.py); these only stop a mistake sooner.
import { formatPercent } from './discounts.js';
import { formatDate, formatNumber } from './displayFormat.js';

export const MAX_UNITS = 1000;
export const MAX_PRODUCTS = 500;

export const PROMOTION_KINDS = [
  { key: 'gift', label: 'N + M sovg‘a', hint: 'N dona olsa, M dona sovg‘a (o‘sha yoki boshqa tovar)' },
  { key: 'percent', label: 'Foizli chegirma', hint: 'Muddat davomida tanlangan tovarlarga foiz chegirma' },
];

export const PROMOTION_SCOPES = [
  { key: 'all', label: 'Hamma tovarlar' },
  { key: 'category', label: 'Kategoriya' },
  { key: 'products', label: 'Tanlangan tovarlar' },
];

export const PROMOTION_FILTERS = [
  { key: '', label: 'Hammasi' },
  { key: 'running', label: 'Amalda' },
  { key: 'scheduled', label: 'Boshlanmagan' },
  { key: 'stopped', label: 'To‘xtatilgan' },
  { key: 'ended', label: 'Tugagan' },
];

export const STATUS_TONES = {
  running: 'var(--accent-emerald)',
  scheduled: 'var(--accent-blue, var(--primary))',
  stopped: 'var(--accent-amber)',
  ended: 'var(--text-muted)',
};

export const EMPTY_FORM = Object.freeze({
  name: '',
  kind: 'gift',
  is_active: true,
  starts_on: '',
  ends_on: '',
  buy: null,
  buy_quantity: '2',
  gift_same: true,
  gift: null,
  gift_quantity: '1',
  times_per_receipt: '',
  percent: '',
  scope: 'all',
  category: '',
  variants: [],
  min_total: '',
});

/** How a product is named in the form: "Olma" or "Olma (1 kg)", as the server names it. */
export function variantLabel(variant) {
  if (!variant) return '';
  if (variant.name && !variant.product_name) return String(variant.name);
  const product = variant.product_name || variant.name || 'Tovar';
  const name = variant.name || '';
  return name && name.toLowerCase() !== 'standart' && name !== product ? `${product} (${name})` : product;
}

const pick = (variant) => (variant ? { id: Number(variant.id), label: variantLabel(variant) } : null);
export const pickedVariant = pick;

/** The form for a promotion the server sent (PromotionOutput). */
export function formFromPromotion(row) {
  const same = Boolean(row.buy_variant && row.gift_variant && row.buy_variant.id === row.gift_variant.id);
  return {
    name: row.name || '',
    kind: row.kind,
    is_active: Boolean(row.is_active),
    starts_on: row.starts_on || '',
    ends_on: row.ends_on || '',
    buy: row.buy_variant ? { id: row.buy_variant.id, label: row.buy_variant.name } : null,
    buy_quantity: row.buy_quantity ? String(row.buy_quantity) : '2',
    gift_same: row.kind === 'gift' ? same : true,
    gift: row.gift_variant && !same ? { id: row.gift_variant.id, label: row.gift_variant.name } : null,
    gift_quantity: row.gift_quantity ? String(row.gift_quantity) : '1',
    times_per_receipt: row.times_per_receipt ? String(row.times_per_receipt) : '',
    percent: row.percent != null ? formatPercent(row.percent) : '',
    scope: row.scope || 'all',
    category: row.category ? String(row.category.id) : '',
    variants: (row.variants || []).map((variant) => ({ id: variant.id, label: variant.name })),
    min_total: row.min_total != null && Number(row.min_total) > 0 ? String(Number(row.min_total)) : '',
  };
}

const wholeNumber = (text) => /^\s*\d+\s*$/.test(String(text ?? '')) ? Number(text) : null;
const decimal = (text) => {
  const value = String(text ?? '').trim().replace(/\s/g, '').replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(value) ? Number(value) : null;
};

/** The first thing that stops the form from being saved, in the server's words; '' when none. */
export function formProblem(form) {
  if (!form.name.trim()) return 'Aksiya nomini yozing.';
  if (form.name.trim().length > 120) return 'Aksiya nomi 120 belgidan oshmasin.';
  if (form.starts_on && form.ends_on && form.ends_on < form.starts_on) return 'Tugash sanasi boshlanish sanasidan oldin bo‘lmasin.';
  if (form.kind === 'gift') {
    if (!form.buy) return 'Olinadigan tovarni tanlang.';
    if (!form.gift_same && !form.gift) return 'Sovg‘a tovarni tanlang.';
    for (const [field, what] of [['buy_quantity', 'Olinadigan soni'], ['gift_quantity', 'Sovg‘a soni']]) {
      const value = wholeNumber(form[field]);
      if (value === null || value < 1 || value > MAX_UNITS) return `${what} 1 dan ${MAX_UNITS} gacha butun son bo‘lsin.`;
    }
    if (form.times_per_receipt !== '') {
      const times = wholeNumber(form.times_per_receipt);
      if (times === null || times < 1 || times > MAX_UNITS) return `Bir chekda necha marta: 1 dan ${MAX_UNITS} gacha yoki bo‘sh (cheksiz).`;
    }
    return '';
  }
  const percent = decimal(form.percent);
  if (percent === null || !(percent > 0 && percent < 100)) return 'Chegirma foizi 0 dan katta va 100 dan kichik bo‘lsin.';
  if (form.scope === 'category' && !form.category) return 'Kategoriyani tanlang.';
  if (form.scope === 'products' && !form.variants.length) return 'Aksiyadagi tovarlarni tanlang.';
  if (form.scope === 'products' && form.variants.length > MAX_PRODUCTS) return `Bitta aksiyada ko‘pi bilan ${MAX_PRODUCTS} ta tovar bo‘ladi.`;
  if (form.min_total !== '' && !(decimal(form.min_total) > 0)) return 'Eng kam chek summasi 0 dan katta bo‘lsin yoki bo‘sh qoldiring.';
  return '';
}

/** The body the server takes (POST sales/promotions/ or PATCH sales/promotions/<id>/). */
export function formPayload(form) {
  const body = {
    name: form.name.trim(),
    kind: form.kind,
    is_active: Boolean(form.is_active),
    starts_on: form.starts_on || null,
    ends_on: form.ends_on || null,
  };
  if (form.kind === 'gift') {
    return {
      ...body,
      buy_variant: form.buy?.id ?? null,
      buy_quantity: wholeNumber(form.buy_quantity),
      gift_variant: form.gift_same ? form.buy?.id ?? null : form.gift?.id ?? null,
      gift_quantity: wholeNumber(form.gift_quantity),
      times_per_receipt: form.times_per_receipt === '' ? null : wholeNumber(form.times_per_receipt),
    };
  }
  return {
    ...body,
    percent: decimal(form.percent)?.toFixed(2) ?? null,
    scope: form.scope,
    category: form.scope === 'category' && form.category ? Number(form.category) : null,
    variants: form.scope === 'products' ? form.variants.map((variant) => variant.id) : [],
    min_total: form.min_total === '' ? null : decimal(form.min_total)?.toFixed(2) ?? null,
  };
}

const sum = (value) => formatNumber(Number(value) || 0);

/** The promotion in one sentence, as the server words it (promotions.describe). */
export function describeForm(form, categoryName = '') {
  if (form.kind === 'gift') {
    const buy = form.buy?.label || 'tovar';
    const n = wholeNumber(form.buy_quantity) || 0;
    const m = wholeNumber(form.gift_quantity) || 0;
    let text = form.gift_same
      ? `${n} + ${m}: «${buy}» — har ${n + m} donadan ${m} donasi sovg‘a`
      : `«${buy}» dan ${n} dona olinsa, «${form.gift?.label || 'tovar'}» dan ${m} dona sovg‘a`;
    const times = wholeNumber(form.times_per_receipt);
    if (times) text += `, bir chekda ${times} martagacha`;
    return text;
  }
  const scope = {
    all: 'hamma tovarlarga',
    category: categoryName ? `«${categoryName}» kategoriyasiga` : 'kategoriyaga',
    products: `tanlangan ${form.variants.length} ta tovarga`,
  }[form.scope];
  let text = `${formatPercent(decimal(form.percent) || 0)}% chegirma ${scope}`;
  if (decimal(form.min_total) > 0) text += `, chek ${sum(form.min_total)} so‘mdan oshsa`;
  return text;
}

/** "1.12.2026 – 31.12.2026", "1.12.2026 dan", "31.12.2026 gacha" or "Muddatsiz". */
export function periodText(row) {
  if (row.starts_on && row.ends_on) return `${formatDate(row.starts_on)} – ${formatDate(row.ends_on)}`;
  if (row.starts_on) return `${formatDate(row.starts_on)} dan`;
  if (row.ends_on) return `${formatDate(row.ends_on)} gacha`;
  return 'Muddatsiz';
}

/** "3 ta chek · −30 000 so‘m · 3 dona sovg‘a", or "Hali ishlatilmagan". */
export function resultsText(stats) {
  const receipts = Number(stats?.receipts) || 0;
  if (!receipts) return 'Hali ishlatilmagan';
  const parts = [`${receipts} ta chek`, `−${sum(stats.off)} so‘m`];
  if (Number(stats.free_quantity) > 0) parts.push(`${formatNumber(Number(stats.free_quantity), 3)} dona sovg‘a`);
  return parts.join(' · ');
}
