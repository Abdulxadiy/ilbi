import test from 'node:test';
import assert from 'node:assert/strict';
import { soumVariant, switchCart, switchReceiptDiscount, toUsd, toUzs, usdVariant } from '../src/utils/usdSale.js';

const charger = { id: 1, currency: 'UZS', price_recommended: '100000.00', price_min: '90000.00', price_partner: '80000.00', card: { price_transfer: '95000.00' } };
const camera = { id: 2, currency: 'USD', price_recommended: '48.00', price_min: '45.00', price_partner: '41.00' };
const retail = (variant) => Number(variant.price_recommended);

test('amounts convert at the rate: dollars to the cent, so\'m to the whole so\'m', () => {
  assert.equal(toUsd('100000', 12500), 8);
  assert.equal(toUsd('99999', 12500), 8);
  assert.equal(toUsd('10000', 12050), 0.83);
  assert.equal(toUzs('8.33', 12050), 100377);
  assert.equal(toUsd('', 12050), '');
  assert.equal(toUsd('5', 0), '5');
});

test('a so\'m variant gets a dollar copy that remembers it; dollar goods stay', () => {
  const copy = usdVariant(charger, 12500);
  assert.deepEqual([copy.currency, copy.price_recommended, copy.price_min, copy.price_partner, copy.card.price_transfer], ['USD', 8, 7.2, 6.4, 7.6]);
  assert.equal(soumVariant(copy), charger);
  assert.equal(usdVariant(copy, 12500), copy);
  assert.equal(usdVariant(camera, 12500), camera);
});

test('the cart goes to dollars and back: default prices follow, typed prices convert', () => {
  const cart = [
    { variant: charger, quantity: 2, customPrice: 100000 },
    { variant: { ...charger, id: 3 }, quantity: 1, customPrice: '95000', discount: { kind: 'amount', value: '5000' } },
    { variant: camera, quantity: 1, customPrice: 48 },
  ];
  const usd = switchCart(cart, { on: true, rate: 12500, defaultPrice: retail });
  assert.deepEqual(usd.map((item) => [item.variant.currency, item.customPrice]), [['USD', 8], ['USD', 7.6], ['USD', 48]]);
  assert.deepEqual(usd[1].discount, { kind: 'amount', value: '0.4' });
  const back = switchCart(usd, { on: false, rate: 12500, defaultPrice: retail });
  assert.deepEqual(back.map((item) => [item.variant.currency, item.customPrice]), [['UZS', 100000], ['UZS', 95000], ['USD', 48]]);
  assert.equal(back[0].variant, charger);
  assert.deepEqual(back[1].discount, { kind: 'amount', value: '5000' });
});

test('a percent receipt discount stays, an amount one converts', () => {
  assert.deepEqual(switchReceiptDiscount({ kind: 'percent', value: '10' }, { on: true, rate: 12500 }), { kind: 'percent', value: '10' });
  assert.deepEqual(switchReceiptDiscount({ kind: 'amount', value: '25000' }, { on: true, rate: 12500 }), { kind: 'amount', value: '2' });
  assert.equal(switchReceiptDiscount(null, { on: true, rate: 12500 }), null);
});
