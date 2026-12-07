// The stock movements tab (Ombor → Harakatlar) in a real browser against a synthetic API: it
// opens on all time with movement kinds in words, not codes; a preset asks for its days and is
// remembered as that preset; days picked on the calendars are asked as they are; the Excel button
// sends the tab's filters and names the file after the period. Set MOVEMENT_FILTER_SHOTS to a
// folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installMovementListFixture } from './browser/movementListFixture.js';
import { pickDay, rangeEnd } from './browser/datePick.js';
import { presetRange, shiftDayKey } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.MOVEMENT_FILTER_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 1000, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installMovementListFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.movementQA?.requests').catch(() => null)));
  };
  const filter = '[data-testid="date-range-filter"]';
  const pressed = () => browser.evaluate(`[...document.querySelectorAll(${js(filter + ' .date-range-pill[aria-pressed="true"]')})].map(node => node.textContent.trim())`);
  const clickButton = label => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${js(label)});
    if (!node) throw Error('Missing button: ' + ${js(label)});
    node.click();
  })()`);
  const LIST = '/api/v1/inventory/movements/';
  const waitList = async expected => {
    await wait(`(() => { const params = movementQA.requests.filter(row => row.path === ${js(LIST)}).at(-1)?.params || {};
      return params.date_from === ${js(expected.date_from)} && params.date_to === ${js(expected.date_to)}; })()`);
    await delay(250);
  };
  const shown = () => browser.evaluate(`[...new Set([...document.body.innerText.matchAll(/Tovar 7\\d\\d/g)].map(match => match[0]))].sort()`);
  const openTab = async () => {
    await wait(`[...document.querySelectorAll('button')].some(node => node.textContent.trim() === 'Harakatlar Tarixi')`);
    await clickButton('Harakatlar Tarixi');
    await wait(`Boolean(document.querySelector(${js(filter)}))`);
  };
  const today = shopDayKey();
  const week = presetRange('week', today);

  // 1. All time by default, and movement kinds in words.
  await browser.call('Page.navigate', { url: `${base}/inventory` });
  await openTab();
  await wait(`document.body.innerText.includes('Tovar 705')`);
  assert.deepEqual(await pressed(), ['Barcha vaqt']);
  const first = await browser.evaluate(`movementQA.requests.filter(row => row.path === ${js(LIST)}).at(-1).params`);
  assert.equal(first.date_from, undefined);
  assert.equal(first.date, undefined);
  const text = await browser.evaluate('document.body.innerText');
  for (const label of ['Kirim', 'Sotuv', 'Mijoz qaytardi', 'Hisobdan chiqarildi (isrof)', 'Boshqa do‘konga o‘tkazildi']) assert.ok(text.includes(label), label);
  assert.ok(!/mijoz_qaytardi|isrofgarchilik|tenant_transfer_out/.test(text), 'no backend codes on the page');
  console.log('PASS the movements tab opens on all time and names the kinds in words');

  // 2. A preset asks for its days and stays that preset after a reload.
  await clickButton('7 kun');
  await waitList({ date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await shown(), ['Tovar 701', 'Tovar 702', 'Tovar 703']);
  const remembered = await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_inventory_filters_v2:7')).movementDate`);
  assert.equal(remembered, 'week');
  // Page.reload returns before the old page is gone: wait for the new one, so nothing below
  // is read from (or clicked on) the page that is being replaced.
  await browser.evaluate('window.qaBeforeReload = true');
  await browser.call('Page.reload', {});
  await wait(`!window.qaBeforeReload && document.readyState === 'complete'`);
  await openTab();
  await waitList({ date_from: week.dateFrom, date_to: week.dateTo });
  assert.deepEqual(await pressed(), ['7 kun']);
  console.log('PASS a preset asks for its days and is remembered as that preset');

  // 3. Days picked on the calendars, then the Excel file for exactly those days and that kind.
  const from = shiftDayKey(today, -25), to = shiftDayKey(today, -3);
  await clickButton('Sana tanlash');
  await wait(`Boolean(document.querySelector('.date-range-custom'))`);
  await pickDay(browser, rangeEnd('from'), from);
  await pickDay(browser, rangeEnd('to'), to);
  await waitList({ date_from: from, date_to: to });
  assert.deepEqual(await shown(), ['Tovar 703', 'Tovar 704']);
  assert.deepEqual(await pressed(), ['Sana tanlash']);
  if (shots) {
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    await delay(250);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, '17-ombor-harakatlari-sana-va-excel.png'), Buffer.from(result.data, 'base64'));
  }
  await clickButton('Excel: harakatlar');
  await wait('movementQA.downloads.length === 1');
  assert.deepEqual(await browser.evaluate('movementQA.downloads'), [`ilbi-ombor-harakatlari-${from}-${to}.xlsx`]);
  const exports = await browser.evaluate(`movementQA.requests.filter(row => row.path.endsWith('/export/')).map(row => row.params)`);
  assert.deepEqual(exports, [{ date_from: from, date_to: to }]);
  console.log('PASS calendar days are asked as picked and the Excel file follows them');

  // 4. "Barcha vaqt" clears the dates again.
  await clickButton('Barcha vaqt');
  await wait(`(() => { const params = movementQA.requests.filter(row => row.path === ${js(LIST)}).at(-1)?.params || {};
    return !('date_from' in params) && !('date_to' in params); })()`);
  await wait(`document.body.innerText.includes('Tovar 705')`);
  console.log('PASS all time clears the dates');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
