import assert from 'node:assert/strict';
import test from 'node:test';

import {
  amount, bonusState, earnedBonus, phoneQuery, ruleFormCheck, saleBonus, spendableBonus,
} from '../src/utils/bonus.js';
import { fillRemainder, mixedPaymentPlan } from '../src/utils/mixedPayment.js';
import { PAYMENT_PART_KINDS, paymentParts, paymentTypeLabel } from '../src/utils/paymentLabels.js';

const plain = text => String(text).replace(/[  ]/g, ' ');

test('the till reads the customer card the server sends', () => {
  const card = bonusState({
    found: true, counterparty: 7, name: 'Mijoz 1', phone_number: '+998901234567',
    balance: '12500.00', spendable: '7500.00', earns: '1500.00', earns_percent: '2.00',
    earns_rule: 'Oltin mijoz', can_use: true, rules_running: 2,
  });
  assert.deepEqual(
    [card.found, card.counterparty, card.name, card.balance, card.spendable, card.earns, card.percent, card.ruleName],
    [true, 7, 'Mijoz 1', 12500, 7500, 1500, 2, 'Oltin mijoz'],
  );
  assert.deepEqual([card.canUse, card.rulesRunning], [true, 2]);
  // A shop with no tiers, and an answer that does not read at all, both mean "nothing to show".
  const empty = bonusState({ found: false, balance: '0.00', spendable: '0.00', earns: '0.00', rules_running: 0 });
  assert.deepEqual([empty.found, empty.balance, empty.percent, empty.rulesRunning], [false, 0, null, 0]);
  assert.deepEqual(bonusState(null), { found: false, balance: 0, spendable: 0, earns: 0, canUse: false, rulesRunning: 0 });
  assert.equal(amount('siz'), 0);
});

test('points cover only the share the shop allows, and never more than the balance', () => {
  // 30% of a 100 000 receipt is 30 000, but the customer has 12 500.
  assert.equal(spendableBonus(12500, 100000, 30), 12500);
  assert.equal(spendableBonus(50000, 100000, 30), 30000);
  // The share is read in tiyin, so a receipt that does not divide evenly rounds down.
  assert.equal(spendableBonus(50000, 1001, 50), 500.5);
  assert.equal(spendableBonus(50000, 100000, 0), 0);
  assert.equal(spendableBonus(0, 100000, 100), 0);
  // No share from the server means the whole receipt may be covered.
  assert.equal(spendableBonus(50000, 100000, null), 50000);
  assert.equal(spendableBonus(50000, 100000, 'siz'), 50000);
});

test('a receipt earns from the money part only', () => {
  assert.equal(earnedBonus(100000, 0, 2), 2000);
  assert.equal(earnedBonus(100000, 40000, 2), 1200);
  // A receipt paid with points alone earns nothing, and neither does one with no tier.
  assert.equal(earnedBonus(100000, 100000, 2), 0);
  assert.equal(earnedBonus(100000, 0, null), 0);
  assert.equal(earnedBonus(100000, 0, 0), 0);
  // Half a tiyin rounds the usual way.
  assert.equal(earnedBonus(1000.25, 0, 1), 10);
});

test('the bonus part is a payment part beside cash, card and credit', () => {
  assert.deepEqual([...PAYMENT_PART_KINDS], ['cash', 'card', 'debt', 'bonus']);
  assert.equal(paymentTypeLabel('bonus'), 'Bonus');
  assert.deepEqual(paymentParts({ payment_type: 'mixed', payment_parts: { cash: '90000.00', bonus: '10000.00' } }),
    [{ kind: 'cash', label: 'Naqd', amount: 90000 }, { kind: 'bonus', label: 'Bonus', amount: 10000 }]);
});

test('the till will not let the cashier spend more points than allowed', () => {
  const plan = mixedPaymentPlan({ cash: '90000', bonus: '10000' }, 100000, 12500);
  assert.equal(plan.problem, null);
  assert.deepEqual(plan.payload, { cash: '90000', bonus: '10000' });
  assert.deepEqual([plan.bonus, plan.kinds], [10000, 2]);

  const over = mixedPaymentPlan({ cash: '80000', bonus: '20000' }, 100000, 12500);
  assert.equal(plain(over.problem), 'Bonus ko‘pi bilan 12500 so‘m ishlatiladi.');
  assert.equal(over.payload, null);
  // A customer with nothing to spend is told so instead of a figure.
  assert.equal(mixedPaymentPlan({ cash: '90000', bonus: '10000' }, 100000, 0).problem,
    'Bu chekda bonus ball ishlatilmaydi.');
  // Points alone still have to add up to the receipt.
  assert.equal(plain(mixedPaymentPlan({ bonus: '10000' }, 100000, 100000).problem), 'Yana 90000 so‘m taqsimlanishi kerak.');
  // A receipt covered by points alone is allowed, and goes to the server as one part.
  assert.deepEqual(mixedPaymentPlan({ bonus: '100000' }, 100000, 100000).payload, { bonus: '100000' });
  assert.equal(mixedPaymentPlan(null, 100000).problem, 'Naqd, karta, nasiya yoki bonus summasini kiriting.');
  assert.match(mixedPaymentPlan({ bonus: 'oz' }, 100000, 100).problem, /^Bonus summasi:/);
});

test('"the rest" fills the bonus part only up to what is allowed', () => {
  assert.deepEqual(fillRemainder({ cash: '40000' }, 100000, 'bonus', 12500),
    { cash: '40000', card: '', debt: '', bonus: '12500' });
  assert.deepEqual(fillRemainder({ cash: '95000' }, 100000, 'bonus', 12500),
    { cash: '95000', card: '', debt: '', bonus: '5000' });
  assert.deepEqual(fillRemainder({ bonus: '12500' }, 100000, 'cash', 12500),
    { cash: '87500', card: '', debt: '', bonus: '12500' });
  // Nothing left to pay leaves the part empty rather than a zero.
  assert.deepEqual(fillRemainder({ cash: '100000' }, 100000, 'bonus', 12500).bonus, '');
});

test('a receipt prints the points it used and earned from its own saved figures', () => {
  const view = saleBonus({ bonus: {
    version: 1, spent: '10000.00', earned: '1800.00', balance_after: '4300.00', percent: '2.00', rule_name: 'Oltin mijoz',
  } });
  assert.deepEqual(view, { spent: 10000, earned: 1800, balanceAfter: 4300, percent: 2, ruleName: 'Oltin mijoz' });
  // Receipts with no points at all print nothing about them.
  assert.equal(saleBonus({ bonus: { spent: '0.00', earned: '0.00', balance_after: '500.00' } }), null);
  assert.equal(saleBonus({}), null);
  assert.equal(saleBonus(null), null);
  assert.equal(saleBonus({ bonus: { spent: '0.00', earned: '500.00' } }).earned, 500);
});

test('a bonus tier is checked before it is sent, the way the server checks it', () => {
  assert.equal(ruleFormCheck({}).error, 'Qoida nomini yozing.');
  assert.equal(ruleFormCheck({ name: 'Oddiy' }).error, 'Bonus foizini yozing (0 dan katta, 100 dan oshmasin).');
  assert.match(ruleFormCheck({ name: 'Oddiy', percent: '0' }).error, /0 dan katta/);
  assert.match(ruleFormCheck({ name: 'Oddiy', percent: '101' }).error, /100 dan oshmasin/);
  assert.match(ruleFormCheck({ name: 'Oddiy', percent: '1,5', min_total: '-5' }).error, /Eng kam chek summasi/);
  assert.match(ruleFormCheck({ name: 'Oddiy', percent: '1.5', max_total: 'ko‘p' }).error, /Eng katta chek summasi: musbat son/);
  assert.match(ruleFormCheck({ name: 'Oddiy', percent: '1.5', min_total: '200000', max_total: '50000' }).error,
    /eng kam summadan kichik bo‘lmasin/);
  assert.equal(ruleFormCheck({ name: 'X'.repeat(121), percent: '1' }).error, 'Qoida nomi 120 belgidan oshmasin.');

  // Commas, spaces and empty bounds are all read the way the shop types them.
  assert.deepEqual(ruleFormCheck({ name: ' Oltin mijoz ', percent: '2,5', min_total: '50 000', max_total: '' }).payload,
    { name: 'Oltin mijoz', percent: '2.5', min_total: '50000', max_total: null, is_active: true });
  assert.deepEqual(ruleFormCheck({ name: 'Kichik', percent: '1', is_active: false }).payload.is_active, false);
});

test('a phone is looked up by its last nine digits', () => {
  assert.equal(phoneQuery('+998 (90) 123-45-67'), '901234567');
  assert.equal(phoneQuery('901234567'), '901234567');
  assert.equal(phoneQuery(''), '');
  assert.equal(phoneQuery(null), '');
});
