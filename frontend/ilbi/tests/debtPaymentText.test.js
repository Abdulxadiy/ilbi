import test from 'node:test';
import assert from 'node:assert/strict';
import { debtPaymentText } from '../src/utils/paymentLabels.js';

const format = value => String(value);

test('a payment reads as money received', () => {
  assert.equal(debtPaymentText({ amount: '150000.00', currency: 'UZS' }, format), '+150000 UZS');
});

test('the opening debt from a file or the old program is not shown as a minus correction', () => {
  const opening = { amount: '-3416000.00', currency: 'UZS', is_correction: true, note: 'XLSX/CSV import #2: boshlang‘ich nasiya. Asl telefon: +998000000000' };
  assert.equal(debtPaymentText(opening, format), 'Boshlang‘ich qarz: 3416000 UZS');
  assert.equal(debtPaymentText({ ...opening, amount: '13100.00' }, format), 'Boshlang‘ich haq: 13100 UZS');
});

test('other corrections say which way the debt moved', () => {
  assert.equal(debtPaymentText({ amount: '-5.50', currency: 'USD', is_correction: true, note: 'Qo‘lda' }, format), 'Qarz qo‘shildi: 5.5 USD');
  assert.equal(debtPaymentText({ amount: '20000', currency: 'UZS', is_correction: true }, format), 'Qarz kamaytirildi: 20000 UZS');
});
