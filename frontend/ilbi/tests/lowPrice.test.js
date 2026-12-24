// The till's note about a price typed below the shop's own: a note only, never a refusal.

import assert from 'node:assert/strict';
import test from 'node:test';

import { lowPrice } from '../src/utils/lowPrice.js';

const retail = { name: 'Sotuv narxi', price: '10000.00' };
const wholesale = { name: 'Ulgurji 1', price: '8000.00' };

test('a price at or above the list price has no note', () => {
  assert.equal(lowPrice('10000', retail, wholesale), null);
  assert.equal(lowPrice(12000, retail, wholesale), null);
});

test('a lowered price names the lowest shop price it went under', () => {
  assert.deepEqual(lowPrice('9000', retail, wholesale), { name: 'Sotuv narxi', price: 10000 });
  assert.deepEqual(lowPrice('8000', retail, wholesale), { name: 'Sotuv narxi', price: 10000 });
  assert.deepEqual(lowPrice('7999', retail, wholesale), { name: 'Ulgurji 1', price: 8000 });
});

test('goods without a wholesale price are measured from their list price', () => {
  assert.deepEqual(lowPrice(1, retail, { name: 'Ulgurji 1', price: 0 }), { name: 'Sotuv narxi', price: 10000 });
  assert.deepEqual(lowPrice(1, retail, { name: 'Ulgurji 1', price: null }), { name: 'Sotuv narxi', price: 10000 });
});

test('a transfer price below Ulgurji 1 is the shop’s own price', () => {
  const transfer = { name: 'O‘tkazma narxi', price: 7500 };
  assert.equal(lowPrice(7500, transfer, wholesale), null);
  assert.deepEqual(lowPrice(7000, transfer, wholesale), { name: 'O‘tkazma narxi', price: 7500 });
});

test('an empty or unfinished price has no note', () => {
  for (const value of ['', null, undefined, 0, 'abc']) assert.equal(lowPrice(value, retail, wholesale), null);
  assert.equal(lowPrice(5, { name: 'Sotuv narxi', price: 0 }, wholesale), null);
});
