import test from 'node:test';
import assert from 'node:assert/strict';
import {
  amountInput, amountsText, balanceEntries, balanceText, paymentBadge, paymentFilterParams, paymentPayload, paymentProblems,
  remainingTotals, statementColumns,
} from '../src/components/inventory/suppliers/supplierMoney.js';

const nbsp = text => text.replace(/ | /g, ' ');

test('balances: owed first in UZS, what suppliers owe us marked, zero dropped', () => {
  const entries = balanceEntries({ USD: '-5.00', UZS: '115000.00', EUR: '0.00' });
  assert.deepEqual(entries.map(entry => [entry.currency, entry.amount, entry.owed]), [
    ['UZS', 11500000, true],
    ['USD', -500, false],
  ]);
  assert.equal(nbsp(balanceText({ UZS: '115000.00', USD: '-5' })), 'Qarzimiz: 115 000 UZS · Haqqimiz: $5.00');
  assert.equal(balanceText({}), 'Hisob-kitob yo‘q');
  assert.equal(balanceText({ UZS: '0.00' }), 'Hisob-kitob yo‘q');
});

test('amountsText shows absolute values and a dash for nothing', () => {
  assert.equal(nbsp(amountsText({ UZS: '-15000.00' })), '15 000 UZS');
  assert.equal(amountsText({}), '—');
  assert.equal(amountsText(null), '—');
});

test('remaining on an intake is its total minus what is paid, in tiyin', () => {
  assert.deepEqual(remainingTotals({ cost_totals: { UZS: '40000.00', USD: '31.10' }, paid_totals: { UZS: '25000.00', USD: '31.10' } }), { UZS: '15000.00' });
  assert.deepEqual(remainingTotals({ cost_totals: { UZS: '0.30' }, paid_totals: { UZS: '0.10' } }), { UZS: '0.20' });
  assert.deepEqual(remainingTotals({ cost_totals: { UZS: '100.00' } }), { UZS: '100.00' });
  assert.deepEqual(remainingTotals(null), {});
});

test('payment badge: overdue wins, nothing for documents without a supplier debt', () => {
  assert.equal(paymentBadge({ payment_status: 'partial', payment_overdue: true }).key, 'overdue');
  assert.equal(paymentBadge({ payment_status: 'paid', payment_overdue: false }).label, 'Nasiya · to‘langan');
  assert.equal(paymentBadge({ payment_status: 'paid', payment_terms: 'paid' }).label, 'Naqdga');
  assert.equal(paymentBadge({ payment_status: 'unpaid', payment_terms: 'credit' }).label, 'Nasiya · to‘lanmagan');
  assert.equal(paymentBadge({ payment_status: null }), null);
  assert.equal(paymentBadge({}), null);
});

test('amount input keeps at most two decimals and refuses letters', () => {
  assert.equal(amountInput('12 345,5'), '12345.5');
  assert.equal(amountInput('10.25'), '10.25');
  assert.equal(amountInput('10.255'), null);
  assert.equal(amountInput('abc'), null);
  assert.equal(amountInput(''), '');
});

test('payment problems and payload', () => {
  assert.deepEqual(Object.keys(paymentProblems({ amount: '', currency: 'EUR', method: 'gift' })).sort(), ['amount', 'currency', 'method']);
  assert.deepEqual(paymentProblems({ amount: '5', currency: 'UZS', method: 'cash' }), {});
  assert.deepEqual(
    paymentPayload({ direction: 'payment', amount: '15000', currency: 'UZS', method: 'card', documentId: '7', note: '  NK-5 ' }),
    { direction: 'payment', amount: '15000.00', currency: 'UZS', method: 'card', note: 'NK-5', document_id: 7 },
  );
  assert.equal('document_id' in paymentPayload({ direction: 'refund', amount: '1', currency: 'USD', method: 'bank', documentId: '' }), false);
});

test('statement columns split a signed row into increase and decrease', () => {
  assert.deepEqual(statementColumns({ amount: '3000.00' }), { increase: 300000, decrease: null });
  assert.deepEqual(statementColumns({ amount: '-20000.00' }), { increase: null, decrease: 2000000 });
});

test('the list filter is either how the goods were taken or how far they are paid', () => {
  assert.deepEqual(paymentFilterParams('all'), {});
  assert.deepEqual(paymentFilterParams('terms-paid'), { terms: 'paid' });
  assert.deepEqual(paymentFilterParams('terms-credit'), { terms: 'credit' });
  assert.deepEqual(paymentFilterParams('overdue'), { payment: 'overdue' });
});
