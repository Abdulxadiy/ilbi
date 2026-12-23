import test from 'node:test';
import assert from 'node:assert/strict';

import { EMPTY_PARTS, fillRemainder, mixedPaymentPlan } from '../src/utils/mixedPayment.js';
import { debtPart, paymentParts, paymentTypeLabel, saleHasDebt } from '../src/utils/paymentLabels.js';

test('a split adds up to the receipt to the tiyin', () => {
  const plan = mixedPaymentPlan({ cash: '50000', card: '30000', debt: '20000' }, 100000);
  assert.equal(plan.problem, null);
  assert.deepEqual(plan.payload, { cash: '50000', card: '30000', debt: '20000' });
  assert.equal(plan.debt, 20000);
  assert.equal(plan.kinds, 3);

  const cents = mixedPaymentPlan({ cash: '0.10', card: '0.20' }, 0.3);
  assert.equal(cents.problem, null);
  assert.deepEqual(cents.payload, { cash: '0.10', card: '0.20' });
});

test('a dollar receipt’s parts are counted in dollars', () => {
  assert.equal(mixedPaymentPlan({ cash: '5' }, 12.5, 0, '$').problem, 'Yana 7.50 $ taqsimlanishi kerak.');
  assert.equal(mixedPaymentPlan({ cash: '13' }, 12.5, 0, '$').problem, 'Qismlar chekdan 0.50 $ ko‘p.');
});

test('what is missing or too much is said in so‘m', () => {
  assert.equal(mixedPaymentPlan({ cash: '50000', card: '40000' }, 100000).problem, 'Yana 10000 so‘m taqsimlanishi kerak.');
  assert.equal(mixedPaymentPlan({ cash: '60000', card: '40000.5' }, 100000).problem, 'Qismlar chekdan 0.50 so‘m ko‘p.');
  assert.equal(mixedPaymentPlan(EMPTY_PARTS, 100000).problem, 'Naqd, karta, nasiya yoki bonus summasini kiriting.');
  assert.equal(mixedPaymentPlan({ cash: '-5' }, 100000).problem, 'Naqd summasi: musbat son, ko‘pi bilan 2 xona kasr.');
  assert.equal(mixedPaymentPlan({ card: '1.234' }, 100000).problem, 'Karta summasi: musbat son, ko‘pi bilan 2 xona kasr.');
  assert.equal(mixedPaymentPlan({ cash: '100000' }, 100000).payload.cash, '100000');
});

test('"the rest" fills one part from the others', () => {
  assert.deepEqual(fillRemainder({ cash: '', card: '30000', debt: '' }, 100000, 'cash'),
    { cash: '70000', card: '30000', debt: '', bonus: '' });
  assert.deepEqual(fillRemainder({ cash: '70000', card: '30000', debt: '5000' }, 100000, 'debt'),
    { cash: '70000', card: '30000', debt: '', bonus: '' });
  assert.deepEqual(fillRemainder({ cash: '0.25' }, 1, 'card'), { cash: '0.25', card: '0.75', debt: '', bonus: '' });
});

test('a receipt’s parts read the same for one kind and for a mix', () => {
  const mixed = { payment_type: 'mixed', total_amount: '100000.00', payment_parts: { cash: '50000.00', debt: '50000.00' } };
  assert.deepEqual(paymentParts(mixed).map((part) => [part.kind, part.amount]), [['cash', 50000], ['debt', 50000]]);
  assert.equal(debtPart(mixed), 50000);
  assert.equal(saleHasDebt(mixed), true);
  const card = { payment_type: 'card', total_amount: '20000.00' };
  assert.deepEqual(paymentParts(card), [{ kind: 'card', label: 'Karta', amount: 20000 }]);
  assert.equal(saleHasDebt(card), false);
  assert.equal(saleHasDebt({ payment_type: 'debt', total_amount: '5' }), true);
  assert.equal(paymentTypeLabel('mixed'), 'Aralash');
});
