import assert from 'node:assert/strict';
import test from 'node:test';

import { axisTicks, chartDayLabel, chartDayTitle, chartRows } from '../src/utils/chartPoints.js';

const day = { date: '2026-12-05', revenue_uzs: '6127000.00', profit_uzs: '1963000.00', sales_count: 20 };

test('an empty answer is one flat zero day, not a demonstration curve', () => {
  for (const nothing of [undefined, null, []]) {
    const rows = chartRows(nothing, { asLine: false, today: '2026-12-05' });
    assert.deepEqual(rows, [{ date: '2026-12-05', sales_count: 0, isEmpty: true }]);
  }
  const line = chartRows([], { today: '2026-12-05' });
  assert.equal(line.length, 2);
  assert.ok(line.every(row => row.isEmpty && !row.revenue_uzs && !row.profit_uzs));
});

test('one day stays one total: no figures are spread over guessed hours', () => {
  const rows = chartRows([day], { period: 'today' });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { date: '2026-12-05', label: 'Kun boshi', sales_count: 0, isEmpty: false });
  assert.deepEqual(rows[1], { ...day, label: 'Hozir' });
  // Every figure on the chart is one the server sent.
  const drawn = rows.reduce((sum, row) => sum + Number(row.revenue_uzs || 0), 0);
  assert.equal(drawn, 6127000);
  assert.equal(rows.reduce((sum, row) => sum + row.sales_count, 0), 20);
});

test('bars draw the single day as it is, and several days are passed through untouched', () => {
  assert.deepEqual(chartRows([day], { asLine: false }), [day]);
  const week = [day, { ...day, date: '2026-12-06' }];
  assert.equal(chartRows(week), week);
  assert.deepEqual(chartRows([day], { period: 'custom' })[1], day);
});

test('days are named the way the rest of the pages write dates', () => {
  assert.equal(chartDayLabel(day), '05.12');
  assert.equal(chartDayTitle(day), '05.12.2026');
  assert.equal(chartDayLabel({ ...day, label: 'Hozir' }), 'Hozir');
  assert.equal(chartDayTitle({ ...day, label: 'Hozir' }), '05.12.2026 · Hozir');
  assert.equal(chartDayLabel({ date: '2026-11-28' }), '28.11');
});

test('an axis gets round steps that cover every value', () => {
  // An empty chart used to read 0, 0, 1, 1, 1 down its axis.
  assert.deepEqual(axisTicks([]), [0, 250, 500, 750, 1000]);
  assert.deepEqual(axisTicks([0, 0]), [0, 250, 500, 750, 1000]);
  assert.deepEqual(axisTicks([6127000, 1963000]), [0, 2000000, 4000000, 6000000, 8000000]);
  assert.deepEqual(axisTicks([1001]), [0, 500, 1000, 1500, 2000]);
  // A loss goes below zero and zero stays on the axis.
  const loss = axisTicks([-120000, 900000]);
  assert.ok(loss.includes(0) && loss[0] <= -120000 && loss.at(-1) >= 900000);
  for (const values of [[12500000000], [3], [-5000], [999999], [7, 'x', null]]) {
    const ticks = axisTicks(values);
    const numbers = values.map(Number).filter(Number.isFinite);
    assert.equal(ticks.length, 5);
    assert.ok(ticks[0] <= Math.min(0, ...numbers) && ticks.at(-1) >= Math.max(...numbers, 1000), String(values));
    assert.ok(ticks.every(tick => !Object.is(tick, -0)));
  }
});
