// The cash desk page (Kassa va smena) in a real browser against a synthetic API: its lists open
// on all time; a preset asks every tab for its days and is remembered as that preset; days picked
// on the calendars are asked as they are; each tab's Excel button sends the tab's search and days
// and names the file after the period. Set CASH_FILTER_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installCashListFixture } from './browser/cashListFixture.js';
import { pickDay, rangeEnd } from './browser/datePick.js';
import { presetRange, shiftDayKey } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.CASH_FILTER_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 1000, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installCashListFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.cashQA?.requests').catch(() => null)));
  };
  const filter = '[data-testid="date-range-filter"]';
  const pressed = () => browser.evaluate(`[...document.querySelectorAll(${js(filter + ' .date-range-pill[aria-pressed="true"]')})].map(node => node.textContent.trim())`);
  const clickButton = label => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${js(label)});
    if (!node) throw Error('Missing button: ' + ${js(label)});
    node.click();
  })()`);
  const listPath = tab => `/api/v1/cashbox/${tab}/`;
  const lastList = tab => browser.evaluate(`cashQA.requests.filter(row => row.path === ${js(listPath(tab))}).at(-1)?.params`);
  const waitList = async (tab, expected) => {
    await wait(`(() => { const params = cashQA.requests.filter(row => row.path === ${js(listPath(tab))}).at(-1)?.params || {};
      return params.date_from === ${js(expected.date_from)} && params.date_to === ${js(expected.date_to)}
        && params.search === ${js(expected.search)}; })()`);
    await delay(250);
  };
  const shown = pattern => browser.evaluate(`[...new Set([...document.body.innerText.matchAll(${pattern})].map(match => match[0]))].sort()`);
  const today = shopDayKey();
  const week = presetRange('week', today);

  // 1. All time by default: every Z-report, no dates asked.
  await browser.call('Page.navigate', { url: `${base}/shifts` });
  await wait(`Boolean(document.querySelector(${js(filter)}))`);
  await wait(`document.body.innerText.includes('Z-#305')`);
  assert.deepEqual(await pressed(), ['Barcha vaqt']);
  const first = await lastList('reports');
  assert.equal(first.date_from, undefined);
  assert.equal(first.date_to, undefined);
  console.log('PASS the cash desk lists open on all time');

  // 2. A preset asks for its days on every tab, and stays that preset after a reload.
  await clickButton('7 kun');
  await waitList('reports', { date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await shown('/Z-#3\\d\\d/g'), ['Z-#301', 'Z-#302', 'Z-#303']);
  const remembered = await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_cash_filters_v1:7')).datePreset`);
  assert.equal(remembered, 'week');
  await clickButton('Chiqimlar Tarixi');
  await waitList('expenses', { date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await shown('/Chiqim 5\\d\\d/g'), ['Chiqim 501', 'Chiqim 502', 'Chiqim 503']);
  // Page.reload returns before the old page is gone: wait for the new one, so nothing below
  // is read from (or clicked on) the page that is being replaced.
  await browser.evaluate('window.qaBeforeReload = true');
  await browser.call('Page.reload', {});
  await wait(`!window.qaBeforeReload && document.readyState === 'complete'`);
  await wait(`Boolean(document.querySelector(${js(filter)}))`);
  await waitList('reports', { date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await pressed(), ['7 kun']);
  console.log('PASS a preset asks every tab for its days and is remembered as that preset');

  // 3. Days picked on the calendars, then each tab's Excel file for exactly those days.
  const from = shiftDayKey(today, -25), to = shiftDayKey(today, -3);
  await clickButton('Sana tanlash');
  await wait(`Boolean(document.querySelector('.date-range-custom'))`);
  await pickDay(browser, rangeEnd('from'), from);
  await pickDay(browser, rangeEnd('to'), to);
  await waitList('reports', { date_from: from, date_to: to });
  assert.deepEqual(await shown('/Z-#3\\d\\d/g'), ['Z-#303', 'Z-#304']);
  assert.deepEqual(await pressed(), ['Sana tanlash']);
  await wait(`document.body.innerText.includes('Topildi: 2 ta')`);
  if (shots) {
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    await browser.evaluate(`document.querySelector('[data-testid="cash-filters"]').scrollIntoView({ block: 'center' })`);
    await delay(250);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, '16-kassa-sana-va-excel.png'), Buffer.from(result.data, 'base64'));
  }
  await clickButton('Excel: Z-hisobotlar');
  await wait('cashQA.downloads.length === 1');
  await clickButton('Qo‘shimcha Kirimlar');
  await waitList('income', { date_from: from, date_to: to });
  await browser.evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Kassa tarixidan qidirish"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Kirim 504');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitList('income', { date_from: from, date_to: to, search: 'Kirim 504' });
  await clickButton('Excel: kirimlar');
  await wait('cashQA.downloads.length === 2');
  await clickButton('Chiqimlar Tarixi');
  await waitList('expenses', { date_from: from, date_to: to, search: 'Kirim 504' });
  await clickButton('Excel: chiqimlar');
  await wait('cashQA.downloads.length === 3');
  assert.deepEqual(await browser.evaluate('cashQA.downloads'), [
    `ilbi-z-hisobotlar-${from}-${to}.xlsx`, `ilbi-kassa-kirimlari-${from}-${to}.xlsx`, `ilbi-kassa-chiqimlari-${from}-${to}.xlsx`,
  ]);
  const exports = await browser.evaluate(`cashQA.requests.filter(row => row.path.endsWith('/export/')).map(row => [row.path, row.params])`);
  assert.deepEqual(exports, [
    ['/api/v1/cashbox/reports/export/', { date_from: from, date_to: to }],
    ['/api/v1/cashbox/income/export/', { search: 'Kirim 504', date_from: from, date_to: to }],
    ['/api/v1/cashbox/expenses/export/', { search: 'Kirim 504', date_from: from, date_to: to }],
  ]);
  console.log('PASS calendar days are asked as picked and every tab’s Excel file follows its search and days');

  // 4. "Barcha vaqt" clears the dates again.
  await clickButton('Barcha vaqt');
  await wait(`(() => { const params = cashQA.requests.filter(row => row.path === ${js(listPath('expenses'))}).at(-1)?.params || {};
    return !('date_from' in params) && !('date_to' in params); })()`);
  console.log('PASS all time clears the dates');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
