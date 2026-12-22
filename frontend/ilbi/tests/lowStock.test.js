import test from 'node:test';
import assert from 'node:assert/strict';
import { inheritedMinimum, isLowStock, minimumPayload } from '../src/utils/lowStock.js';

test('goods are low once the stock reaches the limit, and never without one', () => {
  assert.equal(isLowStock({ stock_quantity: '10.000', min_quantity: '10' }), true);
  assert.equal(isLowStock({ stock_quantity: '10.001', min_quantity: '10' }), false);
  assert.equal(isLowStock({ stock_quantity: '0.000', min_quantity: '10' }), true);
  assert.equal(isLowStock({ stock_quantity: '0.000', min_quantity: null }), false);
  assert.equal(isLowStock({ stock_quantity: '1.000' }), false); // an older server sends no limit
  assert.equal(isLowStock({ quantity: '2.500', min_quantity: '2.5' }), true); // a warehouse row
  assert.equal(isLowStock(undefined), false);
});

test('an empty field means no limit; a comma is a decimal point', () => {
  assert.equal(minimumPayload(''), null);
  assert.equal(minimumPayload('  '), null);
  assert.equal(minimumPayload(undefined), null);
  assert.equal(minimumPayload('10'), '10');
  assert.equal(minimumPayload('2,5'), '2.5');
});

test('a subcategory names the limit it takes from its parent', () => {
  const categories = [{ id: 1, min_quantity: '10' }, { id: 2, min_quantity: null }];
  assert.equal(inheritedMinimum(categories, '1'), '10');
  assert.equal(inheritedMinimum(categories, 2), null);
  assert.equal(inheritedMinimum(categories, ''), null);
  assert.equal(inheritedMinimum(undefined, 1), null);
});
