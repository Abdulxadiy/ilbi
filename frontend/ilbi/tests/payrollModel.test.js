import test from 'node:test';
import assert from 'node:assert/strict';
import {
  amountInput, balanceWords, balancesText, closeState, defaultStart, moneyProblems, monthName, nextMonthStart, percentInput,
  sheetCurrencies, termProblems, termText, totalsOf,
} from '../src/components/payroll/payrollModel.js';

const plain = text => text.replace(/[\u00a0\u202f]/g, ' ');

test('months read in Uzbek and roll over the year', () => {
  assert.equal(monthName('2026-12'), 'Dekabr 2026');
  assert.equal(nextMonthStart('2026-12-31'), '2027-01-01');
  assert.equal(nextMonthStart('2026-02'), '2026-03-01');
  // A new term starts this month, or after the last closed month when that reaches further.
  assert.equal(defaultStart('2026-12-19', null), '2026-12-01');
  assert.equal(defaultStart('2026-12-19', '2026-11-30'), '2026-12-01');
  assert.equal(defaultStart('2026-12-19', '2026-12-31'), '2027-01-01');
});

test('a term reads as the server says it', () => {
  assert.equal(plain(termText({ monthly_amount: '3000000', percent: '2.5', currency: 'UZS' })), 'oyiga 3 000 000, 2.5% savdodan UZS');
  assert.equal(plain(termText({ daily_rate: '150000', percent: '10', percent_base: 'profit', currency: 'UZS' })), 'kuniga 150 000, 10% yalpi foydadan UZS');
  assert.equal(termText({}), 'Oylik to‘xtatilgan');
  assert.deepEqual(termProblems({ starts_on: '2026-11-10', percent: '5' }, '2026-11-30'), {
    starts_on: 'Yopilgan oylarga shart qo‘yib bo‘lmaydi: 2026-12-01 dan boshlang.',
  });
  assert.deepEqual(termProblems({ starts_on: '2026-12-01', percent: '101' }, null), { percent: 'Foiz 0 dan 100 gacha bo‘lsin.' });
});

test('money inputs and problems', () => {
  assert.equal(amountInput('1 500 000,5'), '1500000.5');
  assert.equal(amountInput('-5'), null);
  assert.equal(amountInput('-5', { signed: true }), '-5');
  assert.equal(percentInput('2,55'), '2.55');
  assert.equal(percentInput('1000'), null);
  assert.deepEqual(moneyProblems({ kind: 'fine', amount: '100', note: '' }), { note: 'Sababini yozing (kamida 3 ta belgi).' });
  assert.deepEqual(moneyProblems({ kind: 'bonus', amount: '0' }), { amount: 'Summani kiriting.' });
  assert.deepEqual(moneyProblems({ kind: 'correction', amount: '-5', note: 'Eski qarz', signed: true }), {});
});

test('balances say who owes whom', () => {
  assert.equal(balanceWords('100'), 'Do‘kon xodimga qarz');
  assert.equal(balanceWords('-1'), 'Xodim do‘konga qarz (ortiqcha avans)');
  assert.equal(balanceWords('0.00'), 'Hisob-kitob teng');
  assert.equal(plain(balancesText({ USD: '10', UZS: '0.00' })), '$10.00');
  assert.equal(balancesText({}), '0');
});

test('a month closes in order, from its last day', () => {
  const sheet = { status: 'open', month: '2026-12', next_to_close: '2026-11', today: '2026-12-19', can_close_from: '2026-12-31' };
  assert.deepEqual(closeState(sheet), { can: false, why: 'Avval Noyabr 2026ni yoping: oylar tartib bilan yopiladi.' });
  assert.equal(closeState({ ...sheet, next_to_close: '2026-12' }).why, 'Oyni 31.12.2026 dan boshlab yopish mumkin.');
  assert.deepEqual(closeState({ ...sheet, next_to_close: '2026-12', today: '2026-12-31' }), { can: true, why: '' });
  assert.equal(closeState({ ...sheet, status: 'closed' }).can, false);
});

test('totals add bonuses and take fines off', () => {
  const sheet = { totals: { USD: { accrued: '10' }, UZS: { accrued: '100', bonuses: '20', fines: '5', corrections: '0', paid: '40', to_pay: '75', opening: '0' } } };
  assert.deepEqual(sheetCurrencies(sheet), ['UZS', 'USD']);
  assert.deepEqual(totalsOf(sheet, 'UZS'), { accrued: 115, paid: 40, toPay: 75, opening: 0 });
  assert.deepEqual(sheetCurrencies({}), ['UZS']);
});
