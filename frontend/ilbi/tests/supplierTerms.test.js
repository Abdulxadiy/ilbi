import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_TERMS, balanceAfter, paidNow, termsFromServer, termsPayload, termsProblem, termsSentence,
} from '../src/components/inventory/suppliers/supplierTerms.js';

const plain = text => text.replace(/[\u00a0\u202f]/g, ' ');
const header = extra => ({ supplierId: '3', paymentDueOn: '', ...EMPTY_TERMS, ...extra });
const totals = { UZS: 5_000_000 }; // 50 000 UZS in tiyin
const rights = { canPay: true, canCash: true };

test('an intake is on credit until someone says otherwise', () => {
  assert.equal(termsFromServer({ payment_terms: '' }).paymentTerms, 'credit');
  assert.deepEqual(termsFromServer({ payment_terms: 'partial', payment_method: 'bank', paid_now_amount: '20000.00', paid_now_currency: 'UZS' }),
    { paymentTerms: 'partial', paymentMethod: 'bank', paidNowAmount: '20000', paidNowCurrency: 'UZS' });
  assert.deepEqual(termsPayload(header({ paymentDueOn: '2026-12-31', paymentMethod: 'cash', paidNowAmount: '5' }), rights),
    { payment_due_on: '2026-12-31', payment_terms: 'credit', payment_method: '', paid_now_amount: null, paid_now_currency: '' });
});

test('paid at once has no due date; no supplier has no terms; no right sends no terms', () => {
  assert.deepEqual(termsPayload(header({ paymentTerms: 'paid', paymentMethod: 'cash', paymentDueOn: '2026-12-31' }), rights),
    { payment_due_on: null, payment_terms: 'paid', payment_method: 'cash', paid_now_amount: null, paid_now_currency: '' });
  assert.equal(termsPayload(header({ supplierId: '', paymentTerms: 'paid', paymentMethod: 'cash' }), rights).payment_terms, '');
  assert.deepEqual(termsPayload(header({ paymentTerms: 'paid', paymentMethod: 'cash' }), { canPay: false }), { payment_due_on: null });
  assert.deepEqual(termsPayload(header({ paymentTerms: 'partial', paymentMethod: 'card', paidNowAmount: '20000.5' }), rights),
    { payment_due_on: null, payment_terms: 'partial', payment_method: 'card', paid_now_amount: '20000.50', paid_now_currency: 'UZS' });
});

test('the balance after saving counts the goods and what is paid at once', () => {
  assert.deepEqual(balanceAfter({ UZS: '10000.00' }, header(), totals), { UZS: '60000.00' });
  assert.deepEqual(balanceAfter({ UZS: '10000.00' }, header({ paymentTerms: 'paid' }), totals), { UZS: '10000.00' });
  assert.deepEqual(balanceAfter({ UZS: '-30000.00' }, header({ paymentTerms: 'partial', paidNowAmount: '20000' }), totals), { UZS: '0.00' });
  assert.deepEqual(paidNow(header({ paymentTerms: 'paid' }), { UZS: 100, USD: 0 }), { UZS: 100 });
});

test('a choice that cannot be saved is named before anything is sent', () => {
  assert.equal(termsProblem(header(), totals, rights), '');
  assert.match(termsProblem(header({ paymentTerms: 'paid' }), totals, rights), /Pul qayerdan/);
  assert.match(termsProblem(header({ paymentTerms: 'paid', paymentMethod: 'cash' }), totals, { canPay: true, canCash: false }), /kassa ruxsati/);
  const part = header({ paymentTerms: 'partial', paymentMethod: 'card' });
  assert.match(termsProblem(part, totals, rights), /summani kiriting/);
  assert.equal(termsProblem({ ...part, paidNowAmount: '60000' }, totals, rights), '', 'a draft may still change');
  assert.match(plain(termsProblem({ ...part, paidNowAmount: '60000' }, totals, { ...rights, completing: true })), /60 000 UZS, qabul 50 000 UZS/);
  assert.equal(termsProblem({ ...part, paidNowAmount: '50000' }, totals, { ...rights, completing: true }), '');
});

test('the question before saving says what happens to the money', () => {
  assert.match(plain(termsSentence(header(), totals)), /qarzimiz 50 000 UZS ga oshadi/);
  assert.match(plain(termsSentence(header({ paymentTerms: 'paid', paymentMethod: 'cash' }), totals)), /50 000 UZS to‘lanadi \(Kassadan naqd\), qarz yozilmaydi/);
  assert.match(plain(termsSentence(header({ paymentTerms: 'partial', paymentMethod: 'bank', paidNowAmount: '20000' }), totals)),
    /Hozir 20 000 UZS to‘lanadi \(Bank o‘tkazmasi\), nasiyaga 30 000 UZS yoziladi/);
  assert.equal(termsSentence(header({ supplierId: '' }), totals), '');
});
