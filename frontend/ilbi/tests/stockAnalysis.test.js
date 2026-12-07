import assert from 'node:assert/strict';
import test from 'node:test';

import { presetRange } from '../src/utils/dateRange.js';
import {
  ANALYSIS_TABS,
  MAX_DRAFT_LINES,
  analysisFileName,
  analysisParams,
  countText,
  dayText,
  daysText,
  draftLines,
  draftNote,
  estimateText,
  quantityText,
  rowsBySupplier,
  supplierFileName,
  tabOf,
} from '../src/utils/stockAnalysis.js';

const plain = text => String(text).replace(/[  ]/g, ' ');
const filters = {
  currency: 'UZS', category: '', search: '', supplier: '', showAll: false, balanceMode: 'date', day: '2026-12-07',
  range: { dateFrom: '2026-12-01', dateTo: '2026-12-07' }, showZero: false, abcDay: '2026-12-07',
  oosRange: { dateFrom: '2026-11-08', dateTo: '2026-12-07' }, days: 30,
};

test('a link names its tab; an unknown one opens the recommended order', () => {
  assert.deepEqual(ANALYSIS_TABS.map(tab => tab.slug), ['buyurtma', 'qoldiq', 'abc', 'tugagan', 'muzlagan', 'sotilmayotgan']);
  assert.equal(tabOf('abc').key, 'abc');
  assert.equal(tabOf('tugagan').key, 'oos');
  assert.equal(tabOf('nimadir').key, 'reorder');
  assert.equal(tabOf(null).key, 'reorder');
});

test('each tab asks the server only for what it uses, without empty values', () => {
  assert.deepEqual(analysisParams('reorder', filters), { currency: 'UZS' });
  assert.deepEqual(analysisParams('reorder', { ...filters, showAll: true, supplier: 'Alfa', category: '5', search: '  non ' }),
    { currency: 'UZS', category: '5', search: 'non', supplier: 'Alfa', all: '1' });
  assert.deepEqual(analysisParams('balance', filters), { currency: 'UZS', date_from: '2026-12-07', date_to: '2026-12-07' });
  assert.deepEqual(analysisParams('balance', { ...filters, balanceMode: 'period', showZero: true }),
    { currency: 'UZS', date_from: '2026-12-01', date_to: '2026-12-07', zero: '1' });
  assert.deepEqual(analysisParams('abc', { ...filters, currency: 'USD' }), { currency: 'USD', date_to: '2026-12-07' });
  assert.deepEqual(analysisParams('oos', filters), { currency: 'UZS', date_from: '2026-11-08', date_to: '2026-12-07' });
  assert.deepEqual(analysisParams('frozen', { ...filters, showAll: true, days: 90 }), { currency: 'UZS' });
  assert.deepEqual(analysisParams('unsold', { ...filters, days: 90 }), { currency: 'UZS', days: '90' });
});

test('the 30 and 90 day windows end today', () => {
  assert.deepEqual(presetRange('days30', '2026-12-07'), { dateFrom: '2026-11-08', dateTo: '2026-12-07' });
  assert.deepEqual(presetRange('days90', '2026-03-01'), { dateFrom: '2025-12-02', dateTo: '2026-03-01' });
});

test('file names match the server and one supplier’s order gets its own name', () => {
  assert.equal(analysisFileName('reorder', 'UZS', '2026-12-07'), 'ilbi-buyurtma-tavsiyasi-2026-12-07-UZS.xlsx');
  assert.equal(analysisFileName('frozen', 'USD', '2026-12-07'), 'ilbi-muzlagan-mablag-2026-12-07-USD.xlsx');
  assert.equal(analysisFileName('oos', 'UZS', '2026-12-07'), 'ilbi-tugab-qolgan-kunlar-2026-12-07-UZS.xlsx');
  assert.equal(supplierFileName('Alfa ‘Savdo’ MChJ', 'UZS', '2026-12-07'), 'ilbi-buyurtma-alfa-savdo-mchj-2026-12-07-UZS.xlsx');
  assert.equal(supplierFileName('', 'USD', '2026-12-07'), 'ilbi-buyurtma-taminotchisiz-2026-12-07-USD.xlsx');
  assert.equal(supplierFileName('Ташкент опт', 'UZS', '2026-12-07'), 'ilbi-buyurtma-ташкент-опт-2026-12-07-UZS.xlsx');
  assert.equal(supplierFileName(`${'a'.repeat(39)} b`, 'UZS', '2026-12-07'), `ilbi-buyurtma-${'a'.repeat(39)}-2026-12-07-UZS.xlsx`);
});

test('quantities, days and dates read like the rest of ILBI', () => {
  assert.equal(quantityText('12.000', 'dona'), '12 dona');
  assert.equal(quantityText('4.670', 'kg'), '4,67 kg');
  assert.equal(plain(quantityText('12000')), '12 000');
  assert.equal(quantityText(null, 'dona'), '—');
  // Averages, norms and lost or excess amounts are worked out, so about three figures are enough.
  assert.equal(estimateText('382.070', 'dona'), '382 dona');
  assert.equal(estimateText('38.207', 'dona'), '38,2 dona');
  assert.equal(estimateText('2.833', 'dona'), '2,83 dona');
  assert.equal(estimateText('31.250', 'kg'), '31,3 kg');
  assert.equal(estimateText('0.033', 'kg'), '0,033 kg');
  assert.equal(estimateText('6.000', 'dona'), '6 dona');
  assert.equal(plain(estimateText('1391.330', 'dona')), '1 391 dona');
  assert.equal(estimateText('-12.25'), '-12,3');
  assert.equal(estimateText(null, 'dona'), '—');
  assert.equal(daysText('5.5'), '5,5 kun');
  assert.equal(daysText(null), '—');
  assert.equal(dayText('2026-12-07'), '07.12.2026');
  assert.equal(dayText(''), '—');
  assert.equal(plain(countText(1200, 'tovar')), '1 200 ta tovar');
});

test('a draft intake takes the products to order, with the last price only when it may be seen', () => {
  const rows = [
    { product_variant_id: 1, order: '6.000', unit_cost: '3000.00' },
    { product_variant_id: 2, order: '0.000', unit_cost: '5000.00' },
    { product_variant_id: 3, order: '4.670', unit_cost: null },
  ];
  assert.deepEqual(draftLines(rows), [
    { product_variant_id: 1, quantity: '6.000' },
    { product_variant_id: 3, quantity: '4.670' },
  ]);
  assert.deepEqual(draftLines(rows, { money: true }), [
    { product_variant_id: 1, quantity: '6.000', cost_price: '3000.00' },
    { product_variant_id: 3, quantity: '4.670' },
  ]);
  const many = Array.from({ length: MAX_DRAFT_LINES + 20 }, (_, index) => ({ product_variant_id: index + 1, order: '1' }));
  assert.equal(draftLines(many).length, MAX_DRAFT_LINES);
});

test('the draft’s note says where it came from and names a supplier that has no card', () => {
  assert.equal(draftNote({ supplier: 'Alfa', supplier_id: 4 }, '2026-12-07'), 'Buyurtma tavsiyasidan (07.12.2026)');
  assert.equal(draftNote({ supplier: 'Beta', supplier_id: null }, '2026-12-07'), 'Buyurtma tavsiyasidan (07.12.2026). Ta’minotchi: Beta (kartasi yo‘q)');
  assert.equal(draftNote({}, '2026-12-07'), 'Buyurtma tavsiyasidan (07.12.2026)');
});

test('rows go under their suppliers in the server’s order; a supplier missing from the groups still shows', () => {
  const groups = [
    { supplier: 'Alfa', supplier_label: 'Alfa', supplier_id: 4 },
    { supplier: '', supplier_label: 'Ta’minotchi ko‘rsatilmagan', supplier_id: null },
  ];
  const rows = [
    { product_variant_id: 1, supplier: 'Alfa' },
    { product_variant_id: 2, supplier: '' },
    { product_variant_id: 3, supplier: 'Alfa' },
    { product_variant_id: 4, supplier: 'Gamma' },
  ];
  const result = rowsBySupplier(rows, groups);
  assert.deepEqual(result.map(group => [group.supplier_label, group.rows.map(row => row.product_variant_id)]), [
    ['Alfa', [1, 3]],
    ['Ta’minotchi ko‘rsatilmagan', [2]],
    ['Gamma', [4]],
  ]);
  assert.deepEqual(rowsBySupplier([], groups), []);
});
