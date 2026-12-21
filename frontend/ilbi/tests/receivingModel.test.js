// «Tovar qabul qilish» (v2.2.1): ustama, marja, the header's markup rules, the ⚙ columns and
// Ulgurji 2 kept away from anyone without its permission.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COLUMN_CHOICES, columnChoicesFor, effectivePrice, lineFromImport, marginOf, markupOf, percentText, quantityTotal, readColumns,
  savedSheetLine, selectionState, sheetLineFromVariant, withRules, withTypedMarkup, withTypedPrice,
} from '../src/components/inventory/receiving/receivingModel.js';
import { linePayload, lineFromServer } from '../src/components/inventory/documents/documentModel.js';

const variant = {
  id: 7, product_name: 'KABEK KDK', name: 'Standart', sku: '000007', barcode: '603840', unit: 'dona', currency: 'UZS',
  stock_quantity: '93.000', price_recommended: '25000.00', price_partner: '14000.00', price_min: '12000.00', mxik: '0840', card: { article: 'A-1' },
};

test('ustama and marja follow the owner’s screenshot', () => {
  assert.equal(markupOf('25000', '8000'), 212.5);
  assert.equal(marginOf('25000', '8000'), 68);
  assert.equal(markupOf('25000', '9500'), 163.16);
  assert.equal(marginOf('25000', '9500'), 62);
  assert.equal(markupOf('140000', '100000'), 40);
  assert.equal(marginOf('140000', '100000'), 28.57);
  assert.equal(markupOf('7000', '8000'), -12.5);
  assert.equal(markupOf('', '8000'), null);
  assert.equal(markupOf('25000', '0'), null);
  assert.equal(marginOf('0', '8000'), null);
  assert.equal(percentText(212.5), '212,5');
  assert.equal(percentText(null), '—');
});

test('a typed ustama gives the sale price, rounded up for so‘m', () => {
  const line = { ...sheetLineFromVariant(variant, { wholesale2: true }), costPrice: '8000' };
  const typed = withTypedMarkup(line, '50', '0');
  assert.equal(typed.newPrices.price_recommended, '12000');
  assert.equal(typed.auto.price_recommended, false);
  assert.equal(typed.markupText, '50');
  assert.equal(withTypedMarkup({ ...line, costPrice: '8333' }, '10', '500').newPrices.price_recommended, '9500');
  // A dollar line is not rounded by the so‘m steps.
  assert.equal(withTypedMarkup({ ...line, currency: 'USD', costPrice: '1.10' }, '10', '1000').newPrices.price_recommended, '1.21');
  // Without a purchase price only the text changes.
  assert.equal(withTypedMarkup({ ...line, costPrice: '' }, '50', '0').newPrices.price_recommended, '');
});

test('header rules fill only the prices nobody typed', () => {
  let line = { ...sheetLineFromVariant(variant, { wholesale2: true }), costPrice: '8000' };
  const rules = { min: '25', partner: '50', sale: '100', step: '1000' };
  line = withRules(line, rules, { wholesale2: true });
  assert.deepEqual(line.newPrices, { price_min: '10000', price_partner: '12000', price_recommended: '16000' });
  line = withTypedPrice(line, 'price_recommended', '25 000');
  assert.equal(line.newPrices.price_recommended, '25000');
  line = withRules({ ...line, costPrice: '9000' }, rules, { wholesale2: true });
  assert.deepEqual(line.newPrices, { price_min: '12000', price_partner: '14000', price_recommended: '25000' });
  // Clearing a rule gives the price back to the product.
  line = withRules(line, { ...rules, partner: '' }, { wholesale2: true });
  assert.equal(line.newPrices.price_partner, '');
  assert.equal(effectivePrice(line, 'price_partner'), '14000.00');
});

test('Ulgurji 2 never reaches a person without its right', () => {
  const line = sheetLineFromVariant(variant, { wholesale2: false });
  assert.equal(line.currentPrices.price_min, null);
  const ruled = withRules({ ...line, costPrice: '8000' }, { min: '25', partner: '', sale: '', step: '0' }, { wholesale2: false });
  assert.equal(ruled.newPrices.price_min, '');
  const imported = lineFromImport({ variant, quantity: '3', price_min: '9000', price_partner: '14000' }, { wholesale2: false });
  assert.equal(imported.newPrices.price_min, '');
  assert.equal(imported.currentPrices.price_min, null);
  assert.equal(imported.newPrices.price_partner, '14000');
  const saved = savedSheetLine(lineFromServer({
    id: 1, product_variant: 7, product_name: 'KABEK', variant_name: 'Standart', unit: 'dona', currency: 'UZS', quantity: '1.000',
    current_price_min: '0.00', new_price_min: '0.00', current_price_recommended: '25000.00',
  }), {}, { wholesale2: false });
  assert.equal(saved.currentPrices.price_min, null);
  assert.equal(saved.newPrices.price_min, '');
  assert.equal(linePayload(saved, 'intake', { prices: true }).new_price_min, null);
  assert.deepEqual(columnChoicesFor({ cost: true, wholesale2: false }).map(column => column.key).includes('price_min'), false);
  assert.deepEqual(columnChoicesFor({ cost: false, wholesale2: false }).map(column => column.key).filter(key => ['markup', 'margin'].includes(key)), []);
});

test('an imported line carries what the file set', () => {
  const line = lineFromImport({ variant, quantity: '10', cost_price: '8000', price_recommended: '25000', expires_on: '2027-06-30', note: 'x' }, { wholesale2: true });
  assert.equal(line.quantity, '10');
  assert.equal(line.costPrice, '8000');
  assert.equal(line.newPrices.price_recommended, '25000');
  assert.equal(line.auto.price_recommended, false);
  assert.equal(line.auto.price_partner, true);
  assert.equal(line.expiresOn, '2027-06-30');
  assert.equal(line.article, 'A-1');
  assert.equal(line.mxik, '0840');
});

test('⚙ columns: defaults, saved choices, broken storage', () => {
  const defaults = readColumns(null);
  assert.equal(defaults.price_partner, true);
  assert.equal(defaults.sku, false);
  assert.equal(readColumns('{"sku":true,"markup":false,"x":true}').sku, true);
  assert.equal(readColumns('{"sku":true,"markup":false}').markup, false);
  assert.deepEqual(readColumns('not json'), defaults);
  assert.equal(Object.keys(defaults).length, COLUMN_CHOICES.length);
});

test('totals and the selection box', () => {
  assert.equal(quantityTotal([{ quantity: '10' }, { quantity: '14' }, { quantity: '1.5' }, { quantity: '' }]), 25.5);
  const lines = [{ key: 'a' }, { key: 'b' }];
  assert.deepEqual(selectionState(lines, new Set()), { all: false, some: false, count: 0 });
  assert.deepEqual(selectionState(lines, new Set(['a'])), { all: false, some: true, count: 1 });
  assert.deepEqual(selectionState(lines, new Set(['a', 'b'])), { all: true, some: false, count: 2 });
});
