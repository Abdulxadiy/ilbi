import assert from 'node:assert/strict';
import test from 'node:test';

import { getNavigation } from '../src/components/layout/navigation.js';
import { documentTitle } from '../src/components/layout/pageInfo.js';
import {
  COLUMN_GROUPS,
  MAX_REPORT_DAYS,
  REPORT_COLUMNS,
  activeDays,
  periodProblem,
  presetOf,
  presetRange,
  reportFileName,
} from '../src/utils/dailySummary.js';

test('presets count from the shop day, across month and year ends', () => {
  assert.deepEqual(presetRange('today', '2026-12-06'), { dateFrom: '2026-12-06', dateTo: '2026-12-06' });
  assert.deepEqual(presetRange('week', '2026-12-06'), { dateFrom: '2026-11-30', dateTo: '2026-12-06' });
  assert.deepEqual(presetRange('month', '2026-12-06'), { dateFrom: '2026-12-01', dateTo: '2026-12-06' });
  assert.deepEqual(presetRange('last_month', '2026-12-06'), { dateFrom: '2026-11-01', dateTo: '2026-11-30' });
  assert.deepEqual(presetRange('last_month', '2026-01-15'), { dateFrom: '2025-12-01', dateTo: '2025-12-31' });
  assert.deepEqual(presetRange('last_month', '2028-03-31'), { dateFrom: '2028-02-01', dateTo: '2028-02-29' });
  assert.deepEqual(presetRange('year', '2026-12-06'), { dateFrom: '2026-01-01', dateTo: '2026-12-06' });
  assert.deepEqual(presetRange('week', '2026-03-02'), { dateFrom: '2026-02-24', dateTo: '2026-03-02' });
  assert.deepEqual(presetRange('unknown', '2026-12-06'), presetRange('month', '2026-12-06'));
});

test('a period picked by hand that equals a preset lights that preset', () => {
  assert.equal(presetOf('2026-12-01', '2026-12-06', '2026-12-06'), 'month');
  assert.equal(presetOf('2026-12-06', '2026-12-06', '2026-12-06'), 'today');
  assert.equal(presetOf('2026-12-02', '2026-12-06', '2026-12-06'), '');
  // On the 1st, "today" and "this month" are the same day: the first preset wins.
  assert.equal(presetOf('2026-12-01', '2026-12-01', '2026-12-01'), 'today');
});

test('the period is checked before it is asked for, like the server does', () => {
  assert.equal(periodProblem('2026-12-01', '2026-12-06'), '');
  assert.equal(periodProblem('2026-12-06', '2026-12-06'), '');
  assert.match(periodProblem('', '2026-12-06'), /Ikkala sanani/);
  assert.match(periodProblem('2026-12-07', '2026-12-06'), /keyin bo‘lmasin/);
  assert.equal(periodProblem('2025-12-07', '2026-12-07'), '');
  assert.equal(MAX_REPORT_DAYS, 366);
  assert.match(periodProblem('2025-12-06', '2026-12-07'), /366 kun/);
});

test('every column has one place, and the quiet days can be hidden', () => {
  const keys = REPORT_COLUMNS.map(column => column.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(COLUMN_GROUPS.map(group => group.title), ['Ombor', 'Savdo', 'Natija']);
  assert.deepEqual(keys, [
    'intake', 'supplier_returns', 'supplier_paid', 'receipts', 'sales', 'returned', 'cash', 'card', 'debt',
    'bonus', 'debt_collected', 'discount', 'promotion', 'gross_profit', 'expenses', 'salaries', 'write_offs', 'net_profit',
  ]);
  const quiet = { date: '2026-12-05', ...Object.fromEntries(keys.map(key => [key, key === 'receipts' ? 0 : '0.00'])) };
  const busy = { ...quiet, date: '2026-12-06', expenses: '700.00', net_profit: '-700.00' };
  const supplierOnly = { ...quiet, date: '2026-12-07', supplier_paid: '5500.00' };
  assert.deepEqual(activeDays([quiet, busy, supplierOnly]).map(day => day.date), ['2026-12-06', '2026-12-07']);
  assert.deepEqual(activeDays(undefined), []);
  assert.equal(reportFileName('2026-12-01', '2026-12-06', 'USD'), 'ilbi-kunlik-hisobot-2026-12-01-2026-12-06-USD.xlsx');
});

test('the menu offers the report only to people who may see costs', () => {
  const paths = options => getNavigation(options).map(item => item.to);
  const staff = (...permissions) => ({ user: { permissions }, isOwner: false, isAdmin: false });
  assert.ok(paths({ user: { permissions: [] }, isOwner: true, isAdmin: false }).includes('/reports'));
  assert.ok(paths(staff('*')).includes('/reports'));
  assert.ok(paths(staff('analytics.view_dashboard', 'catalog.view_cost_price')).includes('/reports'));
  assert.ok(!paths(staff('analytics.view_dashboard')).includes('/reports'));
  assert.ok(!paths(staff('catalog.view_cost_price')).includes('/reports'));
  assert.ok(!paths({ user: { permissions: [] }, isOwner: false, isAdmin: true }).includes('/reports'));
  assert.equal(documentTitle('/reports'), 'Hisobotlar — ILBI');
});
