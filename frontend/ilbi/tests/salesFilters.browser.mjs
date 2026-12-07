// The Sales page's date filter and its two Excel files in a real browser against a synthetic
// API: it opens on all time; a preset asks for its days and is remembered as that preset (so
// "Bugun" is today tomorrow too); days picked on the calendars are asked as they are; both Excel
// buttons send the page's filters and name the file after the period. Set SALES_FILTER_SHOTS to
// a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installSalesListFixture } from './browser/salesListFixture.js';
import { pickDay, rangeEnd } from './browser/datePick.js';
import { presetRange, shiftDayKey } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.SALES_FILTER_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installSalesListFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.salesQA?.requests').catch(() => null)));
  };
  const filter = '[data-testid="date-range-filter"]';
  const pressed = () => browser.evaluate(`[...document.querySelectorAll(${js(filter + ' .date-range-pill[aria-pressed="true"]')})].map(node => node.textContent.trim())`);
  const clickButton = label => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${js(label)});
    if (!node) throw Error('Missing button: ' + ${js(label)});
    node.click();
  })()`);
  const lastList = () => browser.evaluate(`salesQA.requests.filter(row => row.path === '/api/v1/sales/').at(-1)?.params`);
  const listed = () => browser.evaluate(`[...new Set([...document.body.innerText.matchAll(/CHK-9\\d\\d/g)].map(match => match[0]))].sort()`);
  const waitList = async expected => {
    await wait(`(() => { const params = salesQA.requests.filter(row => row.path === '/api/v1/sales/').at(-1)?.params || {};
      return params.date_from === ${js(expected.date_from)} && params.date_to === ${js(expected.date_to)}; })()`);
    await delay(250);
  };
  const today = shopDayKey();
  const week = presetRange('week', today);

  // 1. All time by default: every sale, no dates asked.
  await browser.call('Page.navigate', { url: `${base}/sales` });
  await wait(`Boolean(document.querySelector(${js(filter)}))`);
  await wait(`document.body.innerText.includes('CHK-905')`);
  assert.deepEqual(await pressed(), ['Barcha vaqt']);
  const first = await lastList();
  assert.equal(first.date_from, undefined);
  assert.equal(first.date_to, undefined);
  console.log('PASS the Sales page opens on all time');

  // 2. A preset asks for its days, and stays that preset after a reload.
  await clickButton('7 kun');
  await waitList({ date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await listed(), ['CHK-901', 'CHK-902', 'CHK-903']);
  const remembered = await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_sales_filters_v2:7')).datePreset`);
  assert.equal(remembered, 'week');
  // Page.reload returns before the old page is gone: wait for the new one, so nothing below
  // is read from (or clicked on) the page that is being replaced.
  await browser.evaluate('window.qaBeforeReload = true');
  await browser.call('Page.reload', {});
  await wait(`!window.qaBeforeReload && document.readyState === 'complete'`);
  await wait(`Boolean(document.querySelector(${js(filter)}))`);
  await waitList({ date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await pressed(), ['7 kun']);
  console.log('PASS a preset asks for its days and is remembered as that preset');

  // 3. Days picked on the calendars, then both Excel files for exactly those days.
  const from = shiftDayKey(today, -25), to = shiftDayKey(today, -2);
  await clickButton('Sana tanlash');
  await wait(`Boolean(document.querySelector('.date-range-custom'))`);
  await pickDay(browser, rangeEnd('from'), from);
  await pickDay(browser, rangeEnd('to'), to);
  await waitList({ date_from: from, date_to: to });
  assert.deepEqual(await listed(), ['CHK-903', 'CHK-904']);
  assert.deepEqual(await pressed(), ['Sana tanlash']);
  if (shots) {
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    await delay(200);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, '15-savdolar-sana-va-excel.png'), Buffer.from(result.data, 'base64'));
  }
  await clickButton('Excel: cheklar');
  await wait('salesQA.downloads.length === 1');
  await clickButton('Excel: tovarlar bilan');
  await wait('salesQA.downloads.length === 2');
  assert.deepEqual(await browser.evaluate('salesQA.downloads'), [`ilbi-savdolar-${from}-${to}.xlsx`, `ilbi-savdolar-tovarlar-${from}-${to}.xlsx`]);
  const exports = await browser.evaluate(`salesQA.requests.filter(row => row.path === '/api/v1/sales/export/').map(row => row.params)`);
  assert.deepEqual(exports, [{ date_from: from, date_to: to }, { date_from: from, date_to: to, lines: '1' }]);
  console.log('PASS calendar days are asked as picked and both Excel files follow them');

  // 4. "Barcha vaqt" clears the dates again.
  await clickButton('Barcha vaqt');
  await wait(`(() => { const params = salesQA.requests.filter(row => row.path === '/api/v1/sales/').at(-1)?.params || {};
    return !('date_from' in params) && !('date_to' in params); })()`);
  await wait(`document.body.innerText.includes('CHK-905')`);
  console.log('PASS all time clears the dates');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
