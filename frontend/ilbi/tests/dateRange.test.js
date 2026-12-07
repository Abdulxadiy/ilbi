import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

import {
  RANGE_PRESETS,
  dashboardQuery,
  dayLabel,
  isDayKey,
  presetOf,
  presetRange,
  rangeDays,
  rangeFileName,
  rangeLabel,
  rangeProblem,
  shiftDayKey,
} from '../src/utils/dateRange.js';

test('every preset counts from the shop day, across month, year and leap-day ends', () => {
  assert.deepEqual(RANGE_PRESETS.map(({ label }) => label), ['Bugun', 'Kecha', '7 kun', 'Shu oy', 'O‘tgan oy', 'Shu yil']);
  assert.deepEqual(presetRange('yesterday', '2026-12-06'), { dateFrom: '2026-12-05', dateTo: '2026-12-05' });
  assert.deepEqual(presetRange('yesterday', '2027-01-01'), { dateFrom: '2026-12-31', dateTo: '2026-12-31' });
  assert.deepEqual(presetRange('yesterday', '2028-03-01'), { dateFrom: '2028-02-29', dateTo: '2028-02-29' });
  assert.deepEqual(presetRange('week', '2026-12-06'), { dateFrom: '2026-11-30', dateTo: '2026-12-06' });
  assert.deepEqual(presetRange('last_month', '2027-01-15'), { dateFrom: '2026-12-01', dateTo: '2026-12-31' });
  assert.deepEqual(presetRange('year', '2026-12-06'), { dateFrom: '2026-01-01', dateTo: '2026-12-06' });
  assert.equal(shiftDayKey('2026-12-31', 1), '2027-01-01');
});

test('a range picked by hand lights the preset it equals, the first one when two do', () => {
  assert.equal(presetOf('2026-12-05', '2026-12-05', '2026-12-06'), 'yesterday');
  assert.equal(presetOf('2026-12-01', '2026-12-06', '2026-12-06'), 'month');
  assert.equal(presetOf('2026-12-01', '2026-12-01', '2026-12-01'), 'today');
  assert.equal(presetOf('2026-12-02', '2026-12-04', '2026-12-06'), '');
});

test('ranges are checked like the server checks them, with open ends where a list allows them', () => {
  assert.equal(rangeProblem('2026-12-01', '2026-12-06'), '');
  assert.match(rangeProblem('', '2026-12-06'), /Ikkala sanani/);
  assert.equal(rangeProblem('', '', { optional: true }), '');
  assert.equal(rangeProblem('2026-12-01', '', { optional: true }), '');
  assert.match(rangeProblem('2026-12-07', '2026-12-06'), /keyin bo‘lmasin/);
  assert.match(rangeProblem('2026-02-30', '2026-03-01'), /kalendardan/);
  assert.equal(rangeDays('2024-12-07', '2026-12-06'), 730);
  assert.equal(rangeProblem('2024-12-06', '2026-12-06', { maxDays: 731 }), '');
  assert.match(rangeProblem('2024-12-05', '2026-12-06', { maxDays: 731 }), /731 kun/);
  assert.ok(isDayKey('2028-02-29') && !isDayKey('2027-02-29') && !isDayKey('06.12.2026'));
});

test('labels and file names read as dates, not as server keys', () => {
  assert.equal(dayLabel('2026-12-01'), '01.12.2026');
  assert.equal(rangeLabel('2026-12-01', '2026-12-31'), '01.12.2026 – 31.12.2026');
  assert.equal(rangeLabel('2026-12-06', '2026-12-06'), '06.12.2026');
  assert.equal(rangeLabel('2026-12-01', ''), '01.12.2026 dan');
  assert.equal(rangeLabel('', ''), 'Barcha vaqt');
  assert.equal(rangeFileName('ilbi-savdolar', '2026-12-01', '2026-12-31'), 'ilbi-savdolar-2026-12-01-2026-12-31.xlsx');
  assert.equal(rangeFileName('ilbi-savdolar', '', ''), 'ilbi-savdolar.xlsx');
  assert.equal(rangeFileName('ilbi-hisobot', '2026-12-01', '', 'UZS'), 'ilbi-hisobot-2026-12-01-bugungacha-UZS.xlsx');
});

test('the dashboard keeps its own periods and asks for any other range as custom dates', () => {
  const today = '2026-12-06';
  assert.deepEqual(dashboardQuery('2026-12-06', '2026-12-06', today), { period: 'today' });
  assert.deepEqual(dashboardQuery('2026-11-30', '2026-12-06', today), { period: 'this_week' });
  assert.deepEqual(dashboardQuery('2026-12-01', '2026-12-06', today), { period: 'this_month' });
  assert.deepEqual(dashboardQuery('2026-01-01', '2026-12-06', today), { period: 'this_year' });
  // Yesterday and last month have no server period of their own (the old "Kecha" pill sent one and failed).
  assert.deepEqual(dashboardQuery('2026-12-05', '2026-12-05', today),
    { period: 'custom', start_date: '2026-12-05', end_date: '2026-12-05' });
  assert.deepEqual(dashboardQuery('2026-11-01', '2026-11-30', today),
    { period: 'custom', start_date: '2026-11-01', end_date: '2026-11-30' });
  // On the 1st, "today" and "this month" are the same day: the server's "today" answers it.
  assert.deepEqual(dashboardQuery('2026-12-01', '2026-12-01', '2026-12-01'), { period: 'today' });
  // ...unless "Shu oy" was the pill chosen: then it is compared with last month, not with yesterday.
  assert.deepEqual(dashboardQuery('2026-12-01', '2026-12-01', '2026-12-01', 'month'), { period: 'this_month' });
  // On the 7th "7 kun" and "Shu oy" are the same days; the chosen pill decides.
  assert.deepEqual(dashboardQuery('2026-12-01', '2026-12-07', '2026-12-07', 'month'), { period: 'this_month' });
  assert.deepEqual(dashboardQuery('2026-12-01', '2026-12-07', '2026-12-07', 'week'), { period: 'this_week' });
  // A chosen pill that no longer covers the days (the day rolled over) is not trusted.
  assert.deepEqual(dashboardQuery('2026-12-01', '2026-12-07', '2026-12-08', 'month'),
    { period: 'custom', start_date: '2026-12-01', end_date: '2026-12-07' });
  assert.deepEqual(dashboardQuery('2026-12-05', '2026-12-05', today, 'yesterday'),
    { period: 'custom', start_date: '2026-12-05', end_date: '2026-12-05' });
});

test('the filter shows the presets, marks the chosen one and opens the calendars for a picked range', async () => {
  const server = await createServer({ logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: DateRangeFilter } = await server.ssrLoadModule('/src/components/common/DateRangeFilter.jsx');
    const { shopDayKey } = await server.ssrLoadModule('/src/utils/displayFormat.js');
    const today = shopDayKey();
    const render = props => renderToStaticMarkup(createElement(DateRangeFilter, { onChange() {}, ...props }));

    // The page passes back the pill it remembers: on the 1st and the 7th another pill covers the same days.
    const preset = render({ value: presetRange('month', today), preset: 'month', label: 'Tahlil davri' });
    assert.match(preset, /role="group" aria-label="Tahlil davri"/);
    for (const label of ['Bugun', 'Kecha', '7 kun', 'Shu oy', 'O‘tgan oy', 'Shu yil', 'Sana tanlash']) {
      assert.ok(preset.includes(label), label);
    }
    assert.match(preset, /aria-pressed="true"[^>]*>Shu oy</);
    assert.ok(!preset.includes('date-range-custom'), 'calendars stay closed for a preset');
    assert.ok(!preset.includes('Barcha vaqt'));
    assert.match(render({ value: presetRange('week', today) }), /aria-pressed="true"[^>]*>7 kun</);
    // A remembered pill that no longer covers the range is not trusted.
    assert.match(render({ value: presetRange('last_month', today), preset: 'yesterday' }), /aria-pressed="true"[^>]*>O‘tgan oy</);

    const picked = render({ value: { dateFrom: shiftDayKey(today, -20), dateTo: shiftDayKey(today, -10) } });
    assert.ok(picked.includes('date-range-custom') && picked.includes('>Dan<') && picked.includes('>Gacha<'));
    assert.match(picked, /aria-pressed="true"[^>]*>.*Sana tanlash</);
    assert.ok(picked.includes(rangeLabel(shiftDayKey(today, -20), shiftDayKey(today, -10))));

    const all = render({ value: { dateFrom: '', dateTo: '' }, allowAll: true });
    assert.match(all, /aria-pressed="true"[^>]*>Barcha vaqt</);
  } finally {
    await server.close();
  }
});
