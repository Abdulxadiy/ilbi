import assert from 'node:assert/strict';
import test from 'node:test';

import { getNavigation } from '../src/components/layout/navigation.js';
import { documentTitle } from '../src/components/layout/pageInfo.js';
import {
  applyRule,
  changeDirection,
  changeText,
  editPrice,
  editProblems,
  effectivePrices,
  historyFileName,
  historyParams,
  markConflicts,
  markupPercent,
  markupText,
  moneyValue,
  numberInput,
  priceFromMarkup,
  priceTabOf,
  revaluePayload,
  roundUp,
  ruleCents,
  sameMoney,
  tableParams,
} from '../src/utils/prices.js';

const plain = text => text.replace(/[  ]/g, ' ');
const apples = {
  id: 7, product_name: 'Olma', variant_name: 'Standart', currency: 'UZS', unit: 'kg', last_cost: '8000.00',
  price_recommended: '12000.00', price_min: '10000.00', price_partner: '9000.00',
};
const pears = {
  id: 9, product_name: 'Nok', variant_name: 'Qizil', currency: 'UZS', unit: 'kg', last_cost: null,
  price_recommended: '20000.00', price_min: '18000.00', price_partner: '16000.00',
};

test('typed amounts accept spaces and a comma, signs only where asked', () => {
  assert.equal(numberInput('12 500,5'), '12500.5');
  assert.equal(numberInput('12 500'), '12500');
  assert.equal(numberInput('-5'), '');
  assert.equal(numberInput('−5', { signed: true }), '-5');
  assert.equal(numberInput('abc'), '');
  assert.equal(moneyValue(1350000), '13500');
  assert.equal(moneyValue(1250), '12.50');
  assert.ok(sameMoney('12000.00', '12000'));
  assert.ok(!sameMoney('12000.00', '12000.01'));
});

test('the markup is counted like the server: one decimal, half away from zero', () => {
  assert.equal(markupPercent('12000', '8000'), 50);
  assert.equal(markupPercent('20000.00', '15000.00'), 33.3);
  assert.equal(markupPercent('7000', '8000'), -12.5);
  assert.equal(markupPercent('1', '3'), -66.7);
  assert.equal(markupPercent('12000', null), null);
  assert.equal(markupPercent('12000', '0'), null);
  assert.equal(markupText('12000', '8000'), '+50%');
  assert.equal(markupText('20000', '15000'), '+33,3%');
});

test('rounding goes up to the step, in cents, so fractions never drift', () => {
  assert.equal(roundUp(1234500, '1000'), 1300000);
  assert.equal(roundUp(1300000, '1000'), 1300000);
  assert.equal(roundUp(1234500, '0'), 1234500);
  assert.equal(roundUp(1234, '0.1'), 1240);
  assert.equal(priceFromMarkup('8000', '25', '500'), '10000');
  assert.equal(priceFromMarkup('7.35', '30', '0.1'), '9.60');
  assert.equal(priceFromMarkup('', '30', '0'), '');
});

test('bulk rules: percent, markup over the last cost, an amount and one price', () => {
  assert.equal(ruleCents({ method: 'percent', value: '10', step: '0' }, { current: '12000' }), 1320000);
  assert.equal(ruleCents({ method: 'percent', value: '-5', step: '100' }, { current: '12345' }), 1180000);
  assert.equal(ruleCents({ method: 'percent', value: '-5', step: '0' }, { current: '12345' }), 1172775);
  assert.equal(ruleCents({ method: 'markup', value: '40', step: '0' }, { current: '1', cost: '8000' }), 1120000);
  assert.equal(ruleCents({ method: 'markup', value: '40', step: '0' }, { current: '1', cost: null }), null);
  assert.equal(ruleCents({ method: 'amount', value: '-500', step: '0' }, { current: '12000' }), 1150000);
  assert.ok(Number.isNaN(ruleCents({ method: 'amount', value: '-50000', step: '0' }, { current: '12000' })));
  assert.equal(ruleCents({ method: 'exact', value: '9900', step: '0' }, { current: '12000' }), 990000);
  assert.equal(ruleCents({ method: 'percent', value: '', step: '0' }, { current: '12000' }), null);
});

test('typing keeps the price seen first, and typing the same price drops the edit', () => {
  let edits = editPrice({}, apples, 'price_recommended', '13 500');
  assert.deepEqual(edits[7].values, { price_recommended: '13500' });
  assert.deepEqual(edits[7].seen, { price_recommended: '12000.00' });
  // The table reloads with someone else's price; what was seen stays the first one.
  edits = editPrice(edits, { ...apples, price_recommended: '12500.00' }, 'price_recommended', '14000');
  assert.equal(edits[7].seen.price_recommended, '12000.00');
  edits = editPrice(edits, apples, 'price_min', '10000');
  assert.deepEqual(Object.keys(edits[7].values), ['price_recommended']);
  edits = editPrice(edits, apples, 'price_recommended', '');
  assert.deepEqual(edits, {});
});

test('a rule prices the ticked rows and names those it cannot', () => {
  const result = applyRule({}, [apples, pears], { field: 'price_recommended', method: 'markup', value: '60', step: '1000' });
  assert.equal(result.changed, 1);
  assert.deepEqual(result.skipped, ['Nok (Qizil)']);
  assert.equal(result.edits[7].values.price_recommended, '13000');
  // 8000 + 50% is the price apples have: nothing is left to save.
  const level = applyRule({}, [apples], { field: 'price_recommended', method: 'markup', value: '50', step: '0' });
  assert.deepEqual([level.changed, level.same, level.edits], [0, 1, {}]);
  const raised = applyRule({}, [apples, pears], { field: 'price_recommended', method: 'percent', value: '10', step: '500' });
  assert.equal(raised.changed, 2);
  assert.equal(raised.edits[7].values.price_recommended, '13500');
  assert.equal(raised.edits[9].values.price_recommended, '22000');
  // A second rule starts from the price already typed.
  const again = applyRule(raised.edits, [apples], { field: 'price_recommended', method: 'amount', value: '500', step: '0' });
  assert.equal(again.edits[7].values.price_recommended, '14000');
  assert.equal(again.edits[7].seen.price_recommended, '12000.00');
  assert.deepEqual(effectivePrices(again.edits, apples), { price_recommended: '14000', price_min: '10000.00', price_partner: '9000.00' });
});

test('problems: a minimum above the price, a broken number, more than 500 rows', () => {
  const high = editPrice({}, apples, 'price_min', '15000');
  assert.match(editProblems(high)[0].message, /Olma: minimal narx tavsiya narxidan yuqori/);
  assert.deepEqual(editProblems(editPrice({}, apples, 'price_partner', '15000')), []);
  const many = {};
  for (let id = 1; id <= 501; id += 1) many[id] = { row: { ...apples, id }, values: { price_recommended: '1' }, seen: {} };
  assert.match(editProblems(many)[0].message, /500 ta/);
});

test('the save carries only the changed prices and what was seen for them', () => {
  let edits = editPrice({}, apples, 'price_recommended', '13500');
  edits = editPrice(edits, pears, 'price_partner', '17000');
  assert.deepEqual(revaluePayload(edits, '  kurs oshdi '), {
    lines: [
      { variant_id: 7, price_recommended: '13500', seen: { price_recommended: '12000.00' } },
      { variant_id: 9, price_partner: '17000', seen: { price_partner: '16000.00' } },
    ],
    note: 'kurs oshdi',
  });
});

test('after a conflict the changed products take the prices the server has now', () => {
  let edits = editPrice({}, apples, 'price_recommended', '13500');
  edits = editPrice(edits, pears, 'price_recommended', '21000');
  const marked = markConflicts(edits, [7], { 7: { price_partner: '9000.00', price_min: '10000.00', price_recommended: '12500.00' } });
  assert.equal(marked[7].conflict, true);
  assert.deepEqual(marked[7].seen, { price_recommended: '12500.00' });
  assert.equal(marked[7].values.price_recommended, '13500');
  assert.equal(marked[9].conflict, false);
  assert.deepEqual(revaluePayload(marked).lines[0].seen, { price_recommended: '12500.00' });
});

test('history shows how each price moved', () => {
  assert.equal(plain(changeText('12000.00', '13500.00', 'UZS')), '12 000 UZS → 13 500 UZS');
  assert.equal(plain(changeText('12000.00', '12000.00', 'UZS')), '12 000 UZS');
  assert.equal(plain(changeText(null, '9000.00', 'UZS')), '9 000 UZS');
  assert.equal(changeText('1.00', '1.50', 'USD'), '$1.00 → $1.50');
  assert.equal(changeDirection('12000', '13500'), 1);
  assert.equal(changeDirection('12000', '11000'), -1);
  assert.equal(changeDirection(null, '11000'), 0);
});

test('filters become the query, and the file names its days', () => {
  assert.deepEqual(historyParams({ range: { dateFrom: '2026-12-01', dateTo: '2026-12-07' }, source: 'intake', search: 'olma', category: '', variant: '7', batch: '' }), {
    date_from: '2026-12-01', date_to: '2026-12-07', source: 'intake', search: 'olma', category: undefined, variant: '7', batch: undefined,
  });
  assert.equal(historyFileName({ dateFrom: '', dateTo: '' }), 'ilbi-narx-tarixi.xlsx');
  assert.equal(historyFileName({ dateFrom: '2026-12-01', dateTo: '2026-12-07' }), 'ilbi-narx-tarixi-2026-12-01-2026-12-07.xlsx');
  assert.deepEqual(tableParams({ currency: 'USD', category: '3', search: '', inStock: true }), {
    currency: 'USD', category: '3', search: undefined, in_stock: 'true',
  });
  assert.equal(priceTabOf('tarix').key, 'history');
  assert.equal(priceTabOf('nimadir').key, 'revalue');
  assert.equal(priceTabOf(null).key, 'revalue');
});

test('the menu offers prices to those who may see or change products', () => {
  const paths = options => getNavigation(options).map(item => item.to);
  const staff = (...permissions) => ({ user: { permissions }, isOwner: false, isAdmin: false });
  assert.ok(paths({ user: { permissions: [] }, isOwner: true, isAdmin: false }).includes('/catalog/prices'));
  assert.ok(paths(staff('catalog.view_product')).includes('/catalog/prices'));
  assert.ok(paths(staff('catalog.change_product')).includes('/catalog/prices'));
  assert.ok(!paths(staff('sales.add_sale')).includes('/catalog/prices'));
  assert.ok(!paths({ user: { permissions: [] }, isOwner: false, isAdmin: true }).includes('/catalog/prices'));
  assert.equal(documentTitle('/catalog/prices'), 'Narxlar — ILBI');
});
