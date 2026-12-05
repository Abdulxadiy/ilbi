import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  formatCompactNumber, formatDate, formatDateTime, formatDateTimeSeconds, formatExtraUSD, formatLongDate, formatMoney, formatNumber,
  formatShortDateTime,
  formatTime, formatTimeSeconds, formatUSD, formatUZS, shopDayKey, weekdayName,
} from '../src/utils/displayFormat.js';

const nbsp = ' ';

test('numbers are grouped by a no-break space and use a decimal comma', () => {
  assert.equal(formatNumber(16576000), `16${nbsp}576${nbsp}000`);
  assert.equal(formatNumber('12800.00'), `12${nbsp}800`);
  assert.equal(formatNumber(1250.5), `1${nbsp}250,5`);
  assert.equal(formatNumber(999), '999');
  assert.equal(formatNumber(-4955500), `-4${nbsp}955${nbsp}500`);
  assert.equal(formatNumber(0.126), '0,13');
  assert.equal(formatNumber(1.23456, 3), '1,235');
  assert.equal(formatNumber(12, 2, 2), '12,00');
});

test('nothing that is not a number is printed as one', () => {
  for (const value of [null, undefined, '', 'abc', NaN, Infinity]) assert.equal(formatNumber(value), '0');
  assert.equal(formatNumber(-0.001), '0');
});

test('a chart axis gets a short number', () => {
  assert.equal(formatCompactNumber(16576000), '16,6 mln');
  assert.equal(formatCompactNumber(4000000), '4 mln');
  assert.equal(formatCompactNumber(2500000000), '2,5 mlrd');
  assert.equal(formatCompactNumber(12800), '12,8 ming');
  assert.equal(formatCompactNumber(999950), '1 mln');
  assert.equal(formatCompactNumber(950), '950');
  assert.equal(formatCompactNumber(-4955500), '-5 mln');
  assert.equal(formatCompactNumber(0), '0');
  // A chart tick at a quarter of the top value keeps its second decimal when asked.
  assert.equal(formatCompactNumber(3750000, 2), '3,75 mln');
  assert.equal(formatCompactNumber(3750000), '3,8 mln');
});

test('money carries its currency in one fixed place', () => {
  assert.equal(formatUZS(16576000), `16${nbsp}576${nbsp}000 UZS`);
  assert.equal(formatMoney(14500, 'UZS'), `14${nbsp}500 UZS`);
  assert.equal(formatMoney(14500), `14${nbsp}500 UZS`);
  assert.equal(formatMoney(1250.5, 'USD'), '$1,250.50');
  assert.equal(formatUSD(0), '$0.00');
  assert.equal(formatUSD(-7), '-$7.00');
  assert.equal(formatUSD(1234567.891), '$1,234,567.89');
});

test('the dollar part of a figure is named only when there are dollars', () => {
  assert.equal(formatExtraUSD(0), '');
  assert.equal(formatExtraUSD('0.00'), '');
  assert.equal(formatExtraUSD(null), '');
  assert.equal(formatExtraUSD(1250.5), '+ $1,250.50');
  assert.equal(formatExtraUSD(-7), '− $7.00');
  // A zero is never signed.
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatUZS(-0.004), '0 UZS');
});

test('a moment is shown as the clock in Tashkent shows it, whatever the computer zone', () => {
  // 16:27:28 UTC is 21:27:28 in Tashkent; 20:30 UTC is already the next day there.
  const evening = '2026-12-04T16:27:28Z';
  assert.equal(formatDate(evening), '04.12.2026');
  assert.equal(formatTime(evening), '21:27');
  assert.equal(formatTimeSeconds(evening), '21:27:28');
  assert.equal(formatDateTime(evening), '04.12.2026 21:27');
  assert.equal(formatDateTimeSeconds(evening), '04.12.2026 21:27:28');
  assert.equal(formatShortDateTime(evening), '04.12 21:27');
  assert.equal(formatDateTime('2026-12-04T20:30:00Z'), '05.12.2026 01:30');
  assert.equal(shopDayKey('2026-12-04T20:30:00Z'), '2026-12-05');
  assert.equal(formatDateTime(new Date('2026-01-01T00:00:00+05:00')), '01.01.2026 00:00');
  assert.equal(formatDateTime(Date.parse(evening)), '04.12.2026 21:27');
});

test('a calendar day stays that day', () => {
  assert.equal(formatDate('2026-12-04'), '04.12.2026');
  assert.equal(formatLongDate('2026-12-04'), '4-dekabr, 2026');
  assert.equal(formatLongDate('2026-01-31T21:00:00Z'), '1-fevral, 2026');
  assert.equal(weekdayName('2026-12-04'), 'juma');
  assert.equal(weekdayName('2026-12-06'), 'yakshanba');
});

test('a missing or broken date gives the fallback, never "Invalid Date"', () => {
  for (const value of [null, undefined, '', 'not a date']) {
    assert.equal(formatDate(value), '—');
    assert.equal(formatDateTime(value, 'yo‘q'), 'yo‘q');
    assert.equal(formatLongDate(value), '—');
  }
  assert.equal(shopDayKey('not a date'), '');
});

test('pages format through these helpers, not through the browser locale', () => {
  // toLocale*String and Intl formatters give another answer in every browser.
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const allowed = new Set(['utils/displayFormat.js']);
  const offenders = [];
  const walk = folder => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.(jsx?|mjs)$/.test(name) || allowed.has(path.slice(root.length + 1))) continue;
      readFileSync(path, 'utf8').split('\n').forEach((line, index) => {
        if (/\.toLocale(Date|Time)?String\(|Intl\.(DateTimeFormat|NumberFormat)\(/.test(line)) offenders.push(`${path.slice(root.length + 1)}:${index + 1}`);
      });
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
