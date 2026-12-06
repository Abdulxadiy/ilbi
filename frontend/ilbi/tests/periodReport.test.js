import assert from 'node:assert/strict';
import test from 'node:test';
import { isWholeMonth, percentText, periodReportFileName, quantityText } from '../src/utils/periodReport.js';

test('a whole calendar month is told apart from any other period', () => {
  assert.equal(isWholeMonth('2026-11-01', '2026-11-30'), true);
  assert.equal(isWholeMonth('2028-02-01', '2028-02-29'), true);
  assert.equal(isWholeMonth('2026-02-01', '2026-02-28'), true);
  assert.equal(isWholeMonth('2026-11-01', '2026-11-29'), false);
  assert.equal(isWholeMonth('2026-11-02', '2026-11-30'), false);
  assert.equal(isWholeMonth('2026-11-01', '2026-12-31'), false);
  assert.equal(isWholeMonth('', ''), false);
});

test('the workbook is named like the server names it', () => {
  assert.equal(periodReportFileName('2026-11-01', '2026-11-30', 'UZS'), 'ilbi-oylik-hisobot-2026-11-UZS.xlsx');
  assert.equal(periodReportFileName('2026-12-01', '2026-12-06', 'USD'), 'ilbi-davr-hisoboti-2026-12-01-2026-12-06-USD.xlsx');
});

test('shares read as percents and quantities without trailing zeros', () => {
  assert.equal(percentText('0.2512'), '25,1%');
  assert.equal(percentText('1.0000'), '100,0%');
  assert.equal(percentText(null), '—');
  assert.equal(quantityText('15.000'), '15');
  assert.equal(quantityText('1.250'), '1,25');
});
