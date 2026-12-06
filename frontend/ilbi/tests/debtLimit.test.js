import test from 'node:test';
import assert from 'node:assert/strict';
import {
  debtLimitRows,
  debtLimitState,
  formatUzs,
  hasDebtLimit,
  isDebtLimitError,
  parseLimitInput,
} from '../src/utils/debtLimit.js';

const plain = (text) => text.replace(/[  ]/g, ' ');

test('no limit means nothing to show, a zero limit is still a limit', () => {
  assert.equal(hasDebtLimit({ debt_limit_uzs: null }), false);
  assert.equal(hasDebtLimit({}), false);
  assert.equal(hasDebtLimit(null), false);
  assert.equal(debtLimitState({ debt_limit_uzs: null, debt_balance_uzs: '500' }, 100), null);
  assert.equal(hasDebtLimit({ debt_limit_uzs: '0.00' }), true);
  assert.deepEqual(debtLimitState({ debt_limit_uzs: '0.00', debt_balance_uzs: '0.00' }, 1000), {
    limit: 0, debt: 0, available: 0, after: 1000, over: 1000,
  });
});

test('the room left counts the cart and a prepayment', () => {
  assert.deepEqual(debtLimitState({ debt_limit_uzs: '100000.00', debt_balance_uzs: '60000.00' }, 40000), {
    limit: 100000, debt: 60000, available: 40000, after: 100000, over: 0,
  });
  assert.equal(debtLimitState({ debt_limit_uzs: '100000.00', debt_balance_uzs: '60000.00' }, 40000.01).over, 0.01);
  // Already past a lowered limit: nothing left, never a negative figure.
  assert.equal(debtLimitState({ debt_limit_uzs: '50000', debt_balance_uzs: '60000' }, 0).available, 0);
  // The customer left 30 000 with the shop: a zero limit still lets them take that much.
  const prepaid = debtLimitState({ debt_limit_uzs: '0', debt_balance_uzs: '-30000' }, 30000);
  assert.equal(prepaid.available, 30000);
  assert.equal(prepaid.over, 0);
});

test('only the server refusal with figures is a limit error', () => {
  assert.equal(isDebtLimitError({ data: { code: 'debt_limit_exceeded', debt_limit: { limit_uzs: '1' } } }), true);
  assert.equal(isDebtLimitError({ data: { code: 'debt_limit_exceeded' } }), false);
  assert.equal(isDebtLimitError({ data: { detail: 'Omborda yetarli mahsulot qoldig‘i yo‘q' } }), false);
  assert.equal(isDebtLimitError(new Error('offline')), false);
  assert.equal(isDebtLimitError(undefined), false);
});

test('the dialog rows read like the till: limit, debt, sale, after, over', () => {
  const rows = debtLimitRows({
    limit_uzs: '100000.00', debt_uzs: '100000.00', sale_uzs: '10000.00', debt_after_uzs: '110000.00',
  }).map(([name, value]) => [name, plain(value)]);
  assert.deepEqual(rows, [
    ['Nasiya limiti', '100 000 UZS'],
    ['Hozirgi qarz', '100 000 UZS'],
    ['Bu savdo', '10 000 UZS'],
    ['Savdodan keyin', '110 000 UZS'],
    ['Limitdan oshadi', '10 000 UZS'],
  ]);
  assert.equal(plain(formatUzs('1234567.5')), '1 234 567,5 UZS');
});

test('a typed limit is checked before it is sent', () => {
  assert.deepEqual(parseLimitInput('1 500 000'), { value: '1500000' });
  assert.deepEqual(parseLimitInput('0'), { value: '0' });
  assert.deepEqual(parseLimitInput('250000,5'), { value: '250000.5' });
  assert.deepEqual(parseLimitInput('999999999999.99'), { value: '999999999999.99' });
  for (const wrong of ['', '   ', '-5', '1.234', 'abc', '1000000000000']) {
    assert.ok(parseLimitInput(wrong).error, wrong);
  }
});
