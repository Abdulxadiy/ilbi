import assert from 'node:assert/strict';
import test from 'node:test';

import { discountPayload, itemDiscountView, limitPayload, limitProblem, planCart, remainingQuantity, saleDiscountView, voidRefund } from '../src/utils/discounts.js';

// The same cases as backend/apps/sales/tests/test_discounts.py: the till must show the
// total the server will charge, to the tiyin.
const line = (key, label, quantity, price, discount = null) => ({ key, label, quantity, price, discount });

test('a receipt discount is shared to the tiyin like the server shares it', () => {
  const even = planCart(
    [line(3, 'C', '1', '10000'), line(1, 'A', '1', '10000'), line(2, 'B', '1', '10000')],
    { kind: 'amount', value: '100' },
  );
  assert.equal(even.problem, null);
  assert.deepEqual([1, 2, 3].map((key) => even.lines.get(key).saved.receipt), [33.34, 33.33, 33.33]);
  assert.equal(even.saved.amount, 100);

  const uneven = planCart([line(1, 'A', '1', '7'), line(2, 'B', '1', '3')], { kind: 'amount', value: '0.05' });
  assert.deepEqual([1, 2].map((key) => uneven.lines.get(key).saved.receipt), [0.04, 0.01]);

  const byPercent = planCart(
    [line(1, 'A', '1', '9999.99', { kind: 'percent', value: '15' }), line(2, 'B', '1', '5000')],
    { kind: 'percent', value: '10' },
  );
  assert.equal(byPercent.lines.get(1).saved.line, 1500);
  assert.equal(byPercent.saved.receipt, 1350);
  assert.equal(byPercent.total, 12149.99);
});

test('the shop example: line percent and receipt amount', () => {
  const plan = planCart(
    [line(7, 'Olma', 3, 10000, { kind: 'percent', value: '10' }), line(9, 'Asal', 2, 25000)],
    { kind: 'amount', value: '7700' },
  );
  assert.equal(plan.total, 69300);
  assert.equal(plan.totalBefore, 80000);
  assert.deepEqual(plan.saved, { lines: 3000, receipt: 7700, amount: 10700 });
  assert.deepEqual(plan.lines.get(7).saved, { line: 3000, receipt: 2700, amount: 5700 });
  assert.equal(plan.lines.get(7).total, 24300);
  assert.equal(plan.lines.get(9).total, 45000);
});

test('VAT added on top is worked out after the discount', () => {
  const tax = { is_vat_payer: true, vat_rate: '12.00', price_includes_vat: false };
  const plan = planCart([line(1, 'Olma', 1, 10000, { kind: 'percent', value: '10' })], null, tax);
  const apple = plan.lines.get(1);
  assert.deepEqual([apple.net, apple.tax, apple.total], [9000, 1080, 10080]);
  assert.equal(apple.saved.amount, 1120);
  assert.equal(plan.totalBefore, 11200);
});

test('impossible discounts are refused in the server’s words', () => {
  const cases = [
    [[line(1, 'Olma', 1, 1000, { kind: 'amount', value: '1000' })], null, '«Olma» uchun chegirma summadan kam bo‘lishi kerak (1 000 so‘m).', 1],
    [[line(1, 'Olma', 1, 1000, { kind: 'percent', value: '100' })], null, 'Chegirma foizi 100 dan kichik bo‘lishi kerak.', 1],
    [[line(1, 'Olma', 1, '0.10', { kind: 'percent', value: '1' })], null, '«Olma» uchun chegirma 0 so‘mga yaxlitlandi: kattaroq qiymat kiriting.', 1],
    [[line(1, 'Olma', 1, 1000)], { kind: 'amount', value: '1000' }, 'Chek uchun chegirma summadan kam bo‘lishi kerak (1 000 so‘m).', 'receipt'],
    [[line(1, 'Tugma', 1, '0.01'), line(2, 'Olma', 1, 100)], { kind: 'amount', value: '100' },
      'Chek chegirmasidan keyin «Tugma» qatorida pul qolmaydi: chegirmani kamaytiring.', 'receipt'],
    [[line(1, 'Olma', 1, 1000, { kind: 'amount', value: 'abc' })], null, 'Chegirma foiz yoki summa bo‘lib, 0 dan katta bo‘lishi kerak.', 1],
  ];
  for (const [lines, receipt, message, key] of cases) {
    const plan = planCart(lines, receipt);
    assert.deepEqual(plan.problem, { message, key });
    // The till still shows the plain total while the discount is wrong.
    assert.equal(plan.saved.amount, 0);
  }
});

test('a dollar receipt’s messages name dollars', () => {
  const said = (lines, receipt) => planCart(lines, receipt, {}, null, 'USD').problem.message;
  assert.equal(said([line(1, 'Telefon', 1, '1250.50', { kind: 'amount', value: '1250.50' })], null),
    '«Telefon» uchun chegirma summadan kam bo‘lishi kerak ($1,250.50).');
  assert.equal(said([line(1, 'Telefon', 1, 5)], { kind: 'amount', value: '6' }),
    'Chek uchun chegirma summadan kam bo‘lishi kerak ($5.00).');
  assert.equal(said([line(1, 'Telefon', 1, '0.10', { kind: 'percent', value: '1' })], null),
    '«Telefon» uchun chegirma $0.00 ga yaxlitlandi: kattaroq qiymat kiriting.');
});

test('the limit counts a line’s own discount and its receipt share together', () => {
  assert.equal(planCart([line(1, 'Olma', 1, 10000, { kind: 'percent', value: '10' })], null, {}, '10').problem, null);
  assert.equal(planCart([line(1, 'Olma', 1, 10000, { kind: 'amount', value: '1000' })], null, {}, '10.00').problem, null);
  assert.equal(
    planCart([line(1, 'Olma', 1, 10000, { kind: 'amount', value: '1000.01' })], null, {}, '10').problem.message,
    'Chegirma chegarasi 10%: «Olma» uchun jami chegirma 10.01% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.',
  );
  const both = [line(1, 'Olma', 1, 10000, { kind: 'percent', value: '10' }), line(2, 'Asal', 1, 10000)];
  const over = planCart(both, { kind: 'percent', value: '1' }, {}, '10');
  assert.equal(over.problem.key, 1);
  assert.match(over.problem.message, /jami chegirma 10\.9% bo‘lib/);
  assert.equal(planCart(both, { kind: 'percent', value: '1' }, {}, '10.9').problem, null);
  // Only the receipt's share: the receipt discount is the one to change.
  assert.equal(planCart([line(1, 'Olma', 2, 10000)], { kind: 'amount', value: '2001' }, {}, '10').problem.key, 'receipt');
  // No limit for the owner.
  assert.equal(planCart([line(1, 'Olma', 1, 10000, { kind: 'percent', value: '60' })], null, {}, null).problem, null);
});

test('request body and saved-sale views', () => {
  assert.equal(discountPayload(null), null);
  assert.equal(discountPayload({ kind: 'percent', value: '' }), null);
  assert.deepEqual(discountPayload({ kind: 'amount', value: '7 700' }), { kind: 'amount', value: '7700' });
  assert.deepEqual(discountPayload({ kind: 'percent', value: '12,5' }), { kind: 'percent', value: '12.50' });

  const sale = { discount: { kind: 'percent', value: '5.00', lines: '3000.00', receipt: '500.00', amount: '3500.00', total_before: '40000.00' } };
  assert.deepEqual(saleDiscountView(sale), { totalBefore: 40000, lines: 3000, receipt: 500, amount: 3500, receiptLabel: 'Chek chegirmasi 5%' });
  assert.equal(saleDiscountView({ discount: null }), null);
  const item = { total_price: '24300.00', discount: { kind: 'percent', value: '10.00', line: '3000.00', receipt: '2700.00', amount: '5700.00' } };
  assert.deepEqual(itemDiscountView(item), { gross: 30000, line: 3000, lineLabel: 'Chegirma 10%' });
  assert.equal(itemDiscountView({ total_price: '1', discount: null }), null);
});

test('a void gives back the discounted price, shared out by quantity', () => {
  // Three apples at 10000 with 10% off and a share of the receipt discount: 24300 charged.
  const apple = { quantity: '3.000', voided_quantity: '0.000', total_price: '24300.00' };
  assert.equal(voidRefund(apple, '1'), 8100);
  assert.equal(voidRefund({ ...apple, voided_quantity: '1.000' }, '2'), 16200);
  // Uneven shares: the last unit takes what rounding left, as the server does.
  const odd = { quantity: '3', voided_quantity: '0', total_price: '100.00' };
  assert.equal(voidRefund(odd, '1'), 33.33);
  assert.equal(voidRefund({ ...odd, voided_quantity: '1' }, '1'), 33.34);
  assert.equal(voidRefund({ ...odd, voided_quantity: '2' }, '1'), 33.33);
  assert.equal(voidRefund(odd, ''), null);
  assert.equal(voidRefund(odd, '0'), null);
});

test('the shop limit takes 0 to 100 with two decimals', () => {
  assert.deepEqual(['10', '12,5', '0', '100', '7.25', ' 15 '].map(limitPayload), ['10.00', '12.50', '0.00', '100.00', '7.25', '15.00']);
  for (const wrong of ['', '-1', '100.01', '101', '1.234', 'abc', '1e2', '1000']) {
    assert.match(limitProblem(wrong), /0 dan 100 gacha/, wrong);
    assert.equal(limitPayload(wrong), null, wrong);
  }
});


test('what is left of a weighed line can be returned whole', () => {
  assert.equal(remainingQuantity({ quantity: '0.300', voided_quantity: '0.100' }), 0.2);
  assert.equal(remainingQuantity({ quantity: '2.000' }), 2);
});
