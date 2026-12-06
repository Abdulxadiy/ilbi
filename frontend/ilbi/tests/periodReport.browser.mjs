// Period (monthly) report on /reports in a real browser against a synthetic API: the tab opens
// from the link, shows the sample shop's figures, goods, categories, payments, sellers and
// expenses; a whole month is named as a month; Excel downloads the same period and currency;
// the period and currency stay when switching to the day-by-day tab; on a phone nothing spills
// sideways. Set PERIOD_REPORT_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDailySummaryFixture } from './browser/dailySummaryFixture.js';
import { installPeriodReportFixture } from './browser/periodReportFixture.js';
import { presetRange } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';
import { MONTHS, isWholeMonth, periodReportFileName } from '../src/utils/periodReport.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.PERIOD_REPORT_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDailySummaryFixture.toString()})()` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPeriodReportFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.periodReportQA?.requests').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(plain(`document.querySelector(${js(selector)})?.textContent`));
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})].filter(node => node.textContent.trim() === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const lastReport = () => browser.evaluate(`periodReportQA.requests.filter(row => !row.path.endsWith('/export/')).at(-1)?.params`);
  const rows = testId => browser.evaluate(`document.querySelectorAll('[data-testid="${testId}"] tbody tr').length`);
  const selectedTab = () => browser.evaluate(`document.querySelector('[role="tab"][aria-selected="true"]')?.textContent`);
  const screenshot = async (name, { width = 1440, height = 900, view = null } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(250);
    await browser.evaluate(view ? `document.querySelector(${js(view)}).scrollIntoView({ block: 'start' })` : 'window.scrollTo(0, 0)');
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };

  const today = shopDayKey();
  const month = presetRange('month', today);
  const lastMonth = presetRange('last_month', today);
  const monthTitle = ({ dateFrom, dateTo }) => (isWholeMonth(dateFrom, dateTo)
    ? `Oylik hisobot: ${MONTHS[Number(dateFrom.slice(5, 7)) - 1]} ${dateFrom.slice(0, 4)}` : 'Davr hisoboti');

  // 1. A link opens the period tab on this month with the sample shop's figures.
  await browser.call('Page.navigate', { url: `${base}/reports?hisobot=davr` });
  await wait(`Boolean(document.querySelector('[data-testid="period-report"]'))`);
  assert.equal(await selectedTab(), 'Davr hisoboti');
  assert.deepEqual(await lastReport(), { date_from: month.dateFrom, date_to: month.dateTo, currency: 'UZS' });
  assert.equal(await text('[data-testid="period-report"] h3'), monthTitle(month));
  assert.match(await text('[data-testid="period-report"]'), /946 750 UZS/);
  assert.equal(await rows('period-products'), 5);
  assert.equal(await rows('period-categories'), 2);
  assert.equal(await rows('period-sellers'), 2);
  assert.equal(await rows('period-expenses'), 3);
  assert.match(await text('[data-testid="period-sellers"] tfoot'), /^Jami37946 750/);
  assert.match(await text('[data-testid="period-products"]'), /Choy 100 g · Standart/);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('input[type="checkbox"]')].some(node => node.closest('label')?.textContent.includes('harakat'))`), false,
    'The quiet-days switch belongs to the day-by-day tab');
  await screenshot('01-davr-hisoboti-kompyuter.png');
  await screenshot('02-davr-hisoboti-sotuvchilar-xarajatlar.png', { view: '[data-testid="period-sellers"]' });
  console.log('PASS the period tab opens on this month with the figures, goods, sellers and expenses');

  // 2. Last month is a whole month: named as a month, and its Excel file too.
  await click('[data-testid="date-range-filter"] button', 'O‘tgan oy');
  await wait(`document.querySelector('[data-testid="period-report"] h3')?.textContent === ${js(monthTitle(lastMonth))}`);
  assert.deepEqual(await lastReport(), { date_from: lastMonth.dateFrom, date_to: lastMonth.dateTo, currency: 'UZS' });
  await click('button', 'Excel (to‘liq hisobot)');
  await wait('periodReportQA.downloads.length === 1');
  assert.deepEqual(await browser.evaluate('periodReportQA.downloads'), [periodReportFileName(lastMonth.dateFrom, lastMonth.dateTo, 'UZS')]);
  assert.match((await browser.evaluate('periodReportQA.downloads'))[0], /^ilbi-oylik-hisobot-\d{4}-\d{2}-UZS\.xlsx$/);
  const exported = await browser.evaluate(`periodReportQA.requests.filter(row => row.path.endsWith('/export/')).at(-1).params`);
  assert.deepEqual(exported, { date_from: lastMonth.dateFrom, date_to: lastMonth.dateTo, currency: 'UZS' });
  console.log('PASS a whole month is a monthly report and Excel downloads that month');

  // 3. The currency asks again; the day-by-day tab keeps the period and the currency.
  await click('button[role="radio"]', 'USD');
  await wait(`JSON.stringify(${'periodReportQA.requests.filter(row => !row.path.endsWith("/export/")).at(-1)?.params'}) === ${js(JSON.stringify({ date_from: lastMonth.dateFrom, date_to: lastMonth.dateTo, currency: 'USD' }))}`);
  await click('[role="tab"]', 'Kunma-kun');
  await wait(`Boolean(document.querySelector('[data-testid="daily-summary-table"]'))`);
  assert.equal(await selectedTab(), 'Kunma-kun');
  assert.equal(await browser.evaluate('location.search'), '');
  const daily = await browser.evaluate(`dailySummaryQA.requests.filter(row => row.path.endsWith('/daily-summary/')).at(-1).params`);
  assert.deepEqual(daily, { date_from: lastMonth.dateFrom, date_to: lastMonth.dateTo, currency: 'USD' });
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="period-report"]'))`), false);
  await click('[role="tab"]', 'Davr hisoboti');
  await wait(`Boolean(document.querySelector('[data-testid="period-report"]'))`);
  assert.equal(await browser.evaluate('location.search'), '?hisobot=davr');
  await click('button[role="radio"]', 'UZS');
  await wait(`document.querySelector('[data-testid="period-report"]')?.textContent.includes('UZS') && !document.querySelector('[data-testid="period-report"][aria-busy="true"]')`);
  console.log('PASS the tabs share the period and the currency');

  // 4. A phone: the cards stack, the tables scroll inside their panels, the page does not.
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await delay(300);
  const fits = await browser.evaluate(`(() => {
    const table = document.querySelector('[data-testid="period-sellers"] .table-responsive');
    return { page: document.documentElement.scrollWidth <= innerWidth + 1, scrolls: table.scrollWidth > table.clientWidth };
  })()`);
  assert.deepEqual(fits, { page: true, scrolls: true });
  await screenshot('03-davr-hisoboti-telefon.png', { width: 390, height: 844, view: '[data-testid="period-report"]' });
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('PASS on a phone the tables scroll inside their panels');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
