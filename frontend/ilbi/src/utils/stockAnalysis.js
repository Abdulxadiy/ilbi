// Warehouse analysis on /inventory/analysis (iDokon stage 3): tabs, query parameters, file names
// and the small texts shared by the page and its tests. The figures come from the server.
import { formatDate, formatNumber } from './displayFormat.js';

export const ANALYSIS_TABS = [
  {
    key: 'reorder', slug: 'buyurtma', label: 'Buyurtma tavsiyasi', title: 'Buyurtma tavsiyasi',
    text: 'Har tovar keyingi yetkazib berishgacha yetishi uchun qancha olish kerak: kunlik o‘rtacha sotuv, norma va qoldiq bo‘yicha, ta’minotchilarga bo‘lib.',
    file: 'buyurtma-tavsiyasi',
  },
  {
    key: 'balance', slug: 'qoldiq', label: 'Qoldiq va harakat', title: 'Sana bo‘yicha qoldiq va tovar harakati',
    text: 'Tanlangan sanadagi qoldiq yoki davr boshidagi qoldiq, kirim, sotuv, qaytarish, hisobdan chiqarish va inventarizatsiya, davr oxiridagi qoldiq.',
    file: 'qoldiq-va-harakat',
  },
  {
    key: 'abc', slug: 'abc', label: 'ABC tahlil', title: 'ABC tahlil',
    text: 'Oxirgi 90 kun uchta 30 kunlik oraliqda: qaysi tovarlar savdo va foydaning asosini beradi (A), qaysilari kam (C), sotuvi qanchalik barqaror.',
    file: 'abc-tahlil',
  },
  {
    key: 'oos', slug: 'tugagan', label: 'Tugab qolgan kunlar', title: 'Tugab qolgan kunlar (OOS)',
    text: 'Sotiladigan tovar omborda bo‘lmagan kunlar va shu kunlarda qo‘ldan ketgan savdo va foyda.',
    file: 'tugab-qolgan-kunlar',
  },
  {
    key: 'frozen', slug: 'muzlagan', label: 'Muzlagan mablag‘', title: 'Muzlagan mablag‘',
    text: 'Normadan ortiq qoldiq: kerakli zaxiradan ko‘p olingan tovarlarda turib qolgan pul.',
    file: 'muzlagan-mablag',
  },
  {
    key: 'unsold', slug: 'sotilmayotgan', label: 'Sotilmayotgan', title: 'Sotilmayotgan tovarlar',
    text: 'Omborda bor, lekin uzoq vaqt sotilmagan tovarlar: oxirgi sotuv, oxirgi kirim va oxirgi inventarizatsiya bilan.',
    file: 'sotilmayotgan-tovarlar',
  },
];

export const STATE_LABELS = { out: 'Tugagan', urgent: 'Shoshilinch', order: 'Buyurtma kerak', enough: 'Yetarli' };
export const STATE_TONES = { out: 'danger', urgent: 'danger', order: 'warning', enough: 'ok' };
export const STABILITY_LABELS = { X: 'Barqaror', Y: 'O‘zgaruvchan', Z: 'Beqaror', new: 'Yangi tovar' };
export const BASIS_LABELS = { period: 'davrdagi sotuv', before: 'oldingi 90 kun' };
export const UNSOLD_DAYS = [30, 60, 90, 180];
export const MAX_BALANCE_DAYS = 366;
export const MAX_OOS_DAYS = 92;
export const OOS_PRESETS = [
  { value: 'week', label: '7 kun' },
  { value: 'days30', label: '30 kun' },
  { value: 'month', label: 'Shu oy' },
  { value: 'last_month', label: 'O‘tgan oy' },
  { value: 'days90', label: '90 kun' },
];
// Lines of one warehouse document at most (the server's limit).
export const MAX_DRAFT_LINES = 500;

/** The tab a link names (`?tahlil=abc`), or the first one. */
export function tabOf(slug) {
  return ANALYSIS_TABS.find(tab => tab.slug === slug) || ANALYSIS_TABS[0];
}

const clean = params => Object.fromEntries(Object.entries(params).filter(([, value]) => value !== '' && value !== null && value !== undefined && value !== false));

/** What the server is asked for a tab, from the page's filters. */
export function analysisParams(kind, filters) {
  const common = { currency: filters.currency || 'UZS', category: filters.category || '', search: (filters.search || '').trim() };
  switch (kind) {
    case 'reorder':
      return clean({ ...common, supplier: filters.supplier || '', all: filters.showAll ? '1' : '' });
    case 'balance':
      return clean({
        ...common,
        date_from: filters.balanceMode === 'date' ? filters.day : filters.range?.dateFrom,
        date_to: filters.balanceMode === 'date' ? filters.day : filters.range?.dateTo,
        zero: filters.showZero ? '1' : '',
      });
    case 'abc':
      return clean({ ...common, date_to: filters.abcDay || '' });
    case 'oos':
      return clean({ ...common, date_from: filters.oosRange?.dateFrom, date_to: filters.oosRange?.dateTo });
    case 'unsold':
      return clean({ ...common, days: String(filters.days || 30) });
    default:
      return clean(common);
  }
}

/** One supplier's order as a file of its own: "ilbi-buyurtma-alfa-savdo-2026-12-07-UZS.xlsx". */
export function supplierFileName(supplier, currency, todayKey) {
  const slug = String(supplier || '').toLowerCase()
    .replace(/['‘’ʻʼ`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `ilbi-buyurtma-${slug || 'taminotchisiz'}-${todayKey}-${currency}.xlsx`;
}

/** The same name the server gives the workbook. */
export function analysisFileName(kind, currency, todayKey) {
  const tab = ANALYSIS_TABS.find(item => item.key === kind) || ANALYSIS_TABS[0];
  return `ilbi-${tab.file}-${todayKey}-${currency}.xlsx`;
}

/** "12 dona", "4,67 kg"; a dash when there is none. */
export function quantityText(value, unit = '') {
  if (value === null || value === undefined || value === '') return '—';
  return `${formatNumber(value, 3, 0)}${unit ? ` ${unit}` : ''}`;
}

/**
 * An estimate (a daily average, a norm, a lost or an excess amount) to about three significant
 * figures: "382 dona", "38,2 dona", "2,83 dona", "0,033 kg". The Excel file keeps the exact number.
 */
export function estimateText(value, unit = '') {
  if (value === null || value === undefined || value === '') return '—';
  const size = Math.abs(Number(value));
  const places = size >= 100 ? 0 : size >= 10 ? 1 : size >= 1 ? 2 : 3;
  return `${formatNumber(value, places, 0)}${unit ? ` ${unit}` : ''}`;
}

/** "5,5 kun"; a dash when the product does not sell (it lasts forever). */
export function daysText(value) {
  if (value === null || value === undefined || value === '') return '—';
  return `${formatNumber(value, 1, 0)} kun`;
}

/** "07.12.2026" for a day key, or the fallback. */
export function dayText(key, fallback = '—') {
  return key ? formatDate(`${key}T12:00:00Z`) : fallback;
}

/**
 * Lines of a draft intake document for one supplier's recommended order: the products that need
 * ordering, each with its order quantity and (when it may be shown) the last intake price.
 */
export function draftLines(rows, { money = false } = {}) {
  return rows
    .filter(row => Number(row.order) > 0)
    .slice(0, MAX_DRAFT_LINES)
    .map(row => ({
      product_variant_id: row.product_variant_id,
      quantity: String(row.order),
      ...(money && row.unit_cost !== null && row.unit_cost !== undefined ? { cost_price: String(row.unit_cost) } : {}),
    }));
}

/** The note on a draft made from the recommendation, naming a supplier that has no card yet. */
export function draftNote(group, todayKey) {
  const parts = [`Buyurtma tavsiyasidan (${dayText(todayKey)})`];
  if (group.supplier && !group.supplier_id) parts.push(`Ta’minotchi: ${group.supplier} (kartasi yo‘q)`);
  return parts.join('. ');
}

/** The tab's table rows that need the reader's attention first, for the summary line. */
export function countText(count, noun) {
  return `${formatNumber(count, 0)} ta ${noun}`;
}

/** Group the reorder rows under their suppliers, in the server's order. */
export function rowsBySupplier(rows, groups) {
  const byKey = new Map((groups || []).map(group => [group.supplier, { ...group, rows: [] }]));
  for (const row of rows) {
    const key = row.supplier ?? '';
    if (!byKey.has(key)) byKey.set(key, { supplier: key, supplier_label: key || 'Ta’minotchi ko‘rsatilmagan', supplier_id: null, rows: [] });
    byKey.get(key).rows.push(row);
  }
  return [...byKey.values()].filter(group => group.rows.length);
}
