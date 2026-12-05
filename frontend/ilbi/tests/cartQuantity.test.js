import test from 'node:test';
import assert from 'node:assert/strict';
import { countsPieces, settleCartQuantity } from '../src/utils/cartQuantity.js';

test('a dona line settles on whole pieces within the stock', () => {
  assert.equal(countsPieces('dona'), true);
  assert.equal(countsPieces(undefined), true);
  assert.equal(countsPieces('kg'), false);
  assert.deepEqual(settleCartQuantity(0.333, 'dona', 5), { quantity: 1, capped: false });
  assert.deepEqual(settleCartQuantity('2.6', 'dona', 5), { quantity: 3, capped: false });
  assert.deepEqual(settleCartQuantity(1.4, 'dona', 5), { quantity: 1, capped: false });
  // A fraction left in stock from before is not offered to the buyer.
  assert.deepEqual(settleCartQuantity(3, 'dona', 2.167), { quantity: 2, capped: true });
  assert.deepEqual(settleCartQuantity('', 'dona', 4), { quantity: 1, capped: false });
});

test('kg, litr and metr keep their fraction', () => {
  assert.deepEqual(settleCartQuantity(0.333, 'kg', 5), { quantity: 0.333, capped: false });
  assert.deepEqual(settleCartQuantity(2.5, 'litr', 2.25), { quantity: 2.25, capped: true });
  assert.deepEqual(settleCartQuantity(0, 'metr', 3), { quantity: 1, capped: false });
});
