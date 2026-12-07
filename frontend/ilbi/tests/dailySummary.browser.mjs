// Day-by-day summary report (F-27) in a real browser against a synthetic API: the menu offers
// it only to people who may see costs; it opens on this month with one row per day and the
// totals; presets, days picked on the calendars and the currency ask the server again; a period
// the server would refuse is caught before asking; quiet days can be hidden; Excel downloads the same
// period; a failed answer is shown and the next one replaces it; on a phone the table scrolls
// sideways under a date column that stays. Set DAILY_SUMMARY_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDailySummaryFixture } from './browser/dailySummaryFixture.js';
import { pickDay, rangeEnd } from './browser/datePick.js';
import { presetRange } from '../src/utils/dailySummary.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.DAILY_SUMMARY_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDailySummaryFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.dailySummaryQA?.requests').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(plain(`document.querySelector(${js(selector)})?.textContent`));
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})].filter(node => node.textContent.trim() === ${js(label)} || node.textContent.includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const pressed = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="date-range-filter"] button[aria-pressed="true"]')].map(node => node.textContent.trim())`);
  const openCalendars = async () => {
    if (await browser.evaluate(`Boolean(document.querySelector('.date-range-custom'))`)) return;
    await click('[data-testid="date-range-filter"] button', 'Sana tanlash');
    await wait(`Boolean(document.querySelector('.date-range-custom'))`);
  };
  const requests = () => browser.evaluate('dailySummaryQA.requests');
  const lastReport = async () => (await requests()).filter(row => row.path.endsWith('/daily-summary/')).at(-1)?.params;
  const rows = () => browser.evaluate(`document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length`);
  const footer = () => text('[data-testid="daily-summary-table"] tfoot');
  // view: a selector scrolled into sight first (block "start" or "end"); sideways: the table's scroll.
  const screenshot = async (name, { width = 1440, height = 900, view = null, block = 'start', sideways = 0 } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(250);
    if (view) await browser.evaluate(`document.querySelector(${js(view)}).scrollIntoView({ block: ${js(block)} })`);
    await browser.evaluate(`document.querySelector('[data-testid="daily-summary-table"]').closest('.table-responsive').scrollLeft = ${sideways}`);
    await delay(200);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.querySelector('[data-testid="daily-summary-table"]').closest('.table-responsive').scrollLeft = 0`);
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const setRole = async (role, fail = 0) => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`(() => { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('dailySummaryQA.role', ${js(role)}); sessionStorage.setItem('dailySummaryQA.fail', ${js(String(fail))}); })()`);
  };
  const openReport = async () => {
    await browser.call('Page.navigate', { url: `${base}/reports` });
    await wait(`Boolean(document.querySelector('[data-testid="daily-summary"]') || document.querySelector('[role="alert"]'))`);
  };
  const menuHasReports = () => browser.evaluate(`[...document.querySelectorAll('a[href="/reports"]')].length > 0`);

  const today = shopDayKey();
  const month = presetRange('month', today);
  const lastMonth = presetRange('last_month', today);
  const daysIn = ({ dateFrom, dateTo }) => Math.round((Date.parse(dateTo) - Date.parse(dateFrom)) / 86400000) + 1;

  // 1. The owner: this month, a row per day, the totals, and the menu entry.
  await setRole('owner');
  await openReport();
  await wait(`Boolean(document.querySelector('[data-testid="daily-summary-table"]'))`);
  assert.deepEqual(await lastReport(), { date_from: month.dateFrom, date_to: month.dateTo, currency: 'UZS' });
  assert.equal(await rows(), daysIn(month));
  assert.deepEqual(await pressed(), ['Shu oy']);
  assert.match(await footer(), /^Jami · UZS/);
  assert.equal(await browser.evaluate('document.title'), 'Hisobotlar — ILBI');
  assert.ok(await menuHasReports(), 'The owner finds the report in the menu');
  const headers = await browser.evaluate(`[...document.querySelectorAll('[data-testid="daily-summary-table"] thead tr:last-child th')].map(node => node.textContent)`);
  assert.deepEqual(headers.slice(0, 4), ['Kirim (tannarx)', 'Ta’minotchiga qaytarildi', 'Ta’minotchiga to‘landi', 'Cheklar']);
  assert.equal(headers.at(-1), 'Sof foyda');
  await screenshot('01-hisobot-kompyuter.png');
  console.log('PASS the owner opens this month day by day with totals');

  // 2. Days picked on the calendars; quiet days can be hidden without asking again, and the
  // totals stay. In the fixture a day is quiet when it is a multiple of 12 (no sales, intake or
  // payments).
  await openCalendars();
  await pickDay(browser, rangeEnd('from'), '2026-11-01');
  await pickDay(browser, rangeEnd('to'), '2026-11-30');
  await wait(`document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length === 30`);
  assert.deepEqual(await lastReport(), { date_from: '2026-11-01', date_to: '2026-11-30', currency: 'UZS' });
  const before = (await requests()).length;
  const totalsBefore = await footer();
  await click('label', 'Faqat harakat bo‘lgan kunlar');
  await wait(`document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length === 28`);
  assert.ok(!(await text('[data-testid="daily-summary-table"] tbody')).includes('12.11.2026'));
  assert.equal((await requests()).length, before);
  assert.equal(await footer(), totalsBefore);
  await click('label', 'Faqat harakat bo‘lgan kunlar');
  await wait(`document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length === 30`);
  console.log('PASS quiet days hide and come back without a new request');

  // 3. A preset, then a currency, ask the server again.
  await click('button', 'O‘tgan oy');
  await wait(`document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length === ${daysIn(lastMonth)}`);
  assert.deepEqual(await lastReport(), { date_from: lastMonth.dateFrom, date_to: lastMonth.dateTo, currency: 'UZS' });
  await click('button[role="radio"]', 'USD');
  await wait(`(${plain(`document.querySelector('[data-testid="daily-summary-table"] tfoot')?.textContent`)}).startsWith('Jami · USD')`);
  assert.deepEqual(await lastReport(), { date_from: lastMonth.dateFrom, date_to: lastMonth.dateTo, currency: 'USD' });
  assert.match(await text('[data-testid="daily-summary"]'), /\$[\d,]+\.\d{2}/, 'Dollar cards show cents');
  console.log('PASS presets and the currency ask the server again');

  // 4. A period the server would refuse is caught first and never sent; the table and its Excel
  // stay on the last period that was asked for. The calendars never offer an end before the start.
  const asked = (await requests()).length;
  await openCalendars();
  await pickDay(browser, rangeEnd('from'), '2025-01-01');
  await wait(`document.querySelector('[data-testid="date-range-filter"] [role="alert"]')?.textContent.includes('366 kun')`);
  await delay(200);
  assert.equal((await requests()).length, asked, 'A refused period is never sent');
  const endBeforeStart = await browser.evaluate(`(async () => {
    document.querySelector(${js(rangeEnd('to'))}).click();
    await new Promise(resolve => setTimeout(resolve, 100));
    const grid = document.querySelector('.custom-datepicker-wrapper [data-month]');
    const day = grid.querySelector('[data-day="2024-12-31"]');
    return day ? day.disabled : null;
  })()`);
  assert.notEqual(endBeforeStart, false, 'A day before the start cannot end the period');
  await browser.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await delay(100);
  console.log('PASS a period the server would refuse is not sent');

  // 5. Days picked on the calendars, then Excel for exactly that period.
  await pickDay(browser, rangeEnd('from'), '2026-11-25');
  await pickDay(browser, rangeEnd('to'), '2026-12-03');
  await wait(`document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length === 9`);
  assert.deepEqual(await lastReport(), { date_from: '2026-11-25', date_to: '2026-12-03', currency: 'USD' });
  assert.deepEqual(await pressed(), ['Sana tanlash'], 'No preset is lit for a hand-picked period');
  await click('button', 'Excel');
  await wait(`dailySummaryQA.downloads.length === 1`);
  assert.deepEqual(await browser.evaluate('dailySummaryQA.downloads'), ['ilbi-kunlik-hisobot-2026-11-25-2026-12-03-USD.xlsx']);
  const exportCall = (await requests()).filter(row => row.path.endsWith('/export/')).at(-1);
  assert.deepEqual(exportCall.params, { date_from: '2026-11-25', date_to: '2026-12-03', currency: 'USD' });
  console.log('PASS Excel downloads the same period and currency');

  // 6. How each column is counted.
  await click('summary', 'Qanday hisoblanadi?');
  await wait(`document.querySelector('details[open]')?.textContent.includes('Yalpi foyda − Xarajat')`);
  await click('button[role="radio"]', 'UZS');
  await click('button', 'Shu oy');
  await wait(`(${plain(`document.querySelector('[data-testid="daily-summary-table"] tfoot')?.textContent`)}).startsWith('Jami · UZS')`);
  await screenshot('02-hisobot-jami-va-izohlar.png', { view: '[data-testid="daily-summary"] details', block: 'end' });
  console.log('PASS the notes say how each column is counted');

  // 7. A phone: the table scrolls sideways and the date column stays.
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await delay(300);
  const scroll = await browser.evaluate(`(() => {
    const box = document.querySelector('[data-testid="daily-summary-table"]').closest('.table-responsive');
    const cell = document.querySelector('[data-testid="daily-summary-table"] tbody td');
    const before = cell.getBoundingClientRect().left;
    box.scrollLeft = 400;
    return { scrolls: box.scrollWidth > box.clientWidth, moved: box.scrollLeft > 0, stays: Math.abs(cell.getBoundingClientRect().left - before) < 1, page: document.documentElement.scrollWidth <= window.innerWidth + 1 };
  })()`);
  assert.deepEqual(scroll, { scrolls: true, moved: true, stays: true, page: true });
  await browser.evaluate(`document.querySelector('[data-testid="daily-summary-table"]').closest('.table-responsive').scrollLeft = 0`);
  await screenshot('03-hisobot-telefon.png', { width: 390, height: 844, view: '[data-testid="daily-summary"]' });
  await screenshot('04-hisobot-telefon-jadval.png', { width: 390, height: 844, view: '[data-testid="daily-summary-table"]', sideways: 520 });
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('PASS on a phone the table scrolls under a date column that stays');

  // 8. A failed answer is shown with "Qayta urinish", which asks for the same days again; another
  // period's answer replaces a failure too. (On the 7th "7 kun" is this month's days: only the
  // retry asks again for those, so the test does not depend on the day it runs.)
  const rowCount = `document.querySelectorAll('[data-testid="daily-summary-table"] tbody tr').length`;
  await setRole('owner', 1);
  await openReport();
  await wait(`document.body.textContent.includes('Serverda xatolik yuz berdi')`);
  await click('button', 'Qayta urinish');
  await wait(`${rowCount} === ${Number(today.slice(8))}`);
  assert.ok(!(await browser.evaluate(`document.body.textContent.includes('Serverda xatolik yuz berdi')`)));
  await browser.evaluate(`sessionStorage.setItem('dailySummaryQA.fail', '1')`);
  await click('button', 'Kecha');
  await wait(`document.body.textContent.includes('Serverda xatolik yuz berdi')`);
  await click('button', '7 kun');
  await wait(`${rowCount} === 7`);
  assert.ok(!(await browser.evaluate(`document.body.textContent.includes('Serverda xatolik yuz berdi')`)));
  console.log('PASS a failed answer is shown, "Qayta urinish" and the next period replace it');

  // 9. Without the cost permission: no menu entry, a clear message, no request.
  await setRole('manager');
  await openReport();
  await wait(`document.body.textContent.includes('ruxsatlari kerak')`);
  assert.equal((await requests()).length, 0);
  assert.equal(await menuHasReports(), false);
  await setRole('accountant');
  await openReport();
  await wait(`Boolean(document.querySelector('[data-testid="daily-summary-table"]'))`);
  assert.ok(await menuHasReports());
  console.log('PASS only people who may see costs get the report');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
