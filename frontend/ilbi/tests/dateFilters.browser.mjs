// The shared calendar date filter in a real browser against a synthetic API. The dashboard opens
// on today; "Kecha" and "O‘tgan oy" ask for their exact days (the server has no period of its
// own for them); any from–to range is picked on the calendars and asked as "custom"; a range
// the server would refuse is caught first and never sent; the built-in periods keep their
// server names; on a phone the filter wraps inside the screen. Set DATE_FILTER_SHOTS to a
// folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDashboardFixture } from './browser/dashboardFixture.js';
import { pickDay, rangeEnd } from './browser/datePick.js';
import { presetRange, rangeLabel, shiftDayKey } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.DATE_FILTER_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDashboardFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.dashboardQA?.requests').catch(() => null)));
  };
  const filter = '[data-testid="date-range-filter"]';
  const pressed = () => browser.evaluate(`[...document.querySelectorAll(${js(filter + ' .date-range-pill[aria-pressed="true"]')})].map(node => node.textContent.trim())`);
  const clickPill = label => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(filter + ' .date-range-pill')})].find(node => node.textContent.trim() === ${js(label)});
    if (!node) throw Error('Missing pill: ' + ${js(label)});
    node.click();
  })()`);
  const requests = () => browser.evaluate('dashboardQA.requests');
  const waitFor = async params => {
    await wait(`JSON.stringify(dashboardQA.requests.at(-1)) === ${js(JSON.stringify(params))}`);
    await wait(`!document.querySelector('.dashboard-page [aria-busy="true"]')`);
  };
  const caption = () => browser.evaluate(`document.querySelector(${js(filter + ' .date-range-caption')})?.textContent || ''`);
  const screenshot = async (name, { width = 1440, height = 900, view = null } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(250);
    if (view) await browser.evaluate(`document.querySelector(${js(view)}).scrollIntoView({ block: 'start' })`);
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };

  const today = shopDayKey();
  const yesterday = presetRange('yesterday', today);
  const lastMonth = presetRange('last_month', today);

  // 1. The dashboard opens on today with the server's own "today".
  await browser.call('Page.navigate', { url: `${base}/dashboard` });
  await wait(`Boolean(document.querySelector(${js(filter)}))`);
  await waitFor({ period: 'today' });
  assert.deepEqual(await pressed(), ['Bugun']);
  assert.equal(await caption(), rangeLabel(today, today));
  console.log('PASS the dashboard opens on today');

  // 2. Yesterday and last month have no server period of their own: their days are asked for.
  await clickPill('Kecha');
  await waitFor({ period: 'custom', start_date: yesterday.dateFrom, end_date: yesterday.dateTo });
  assert.deepEqual(await pressed(), ['Kecha']);
  await clickPill('O‘tgan oy');
  await waitFor({ period: 'custom', start_date: lastMonth.dateFrom, end_date: lastMonth.dateTo });
  assert.equal(await caption(), rangeLabel(lastMonth.dateFrom, lastMonth.dateTo));
  console.log('PASS Kecha and O‘tgan oy ask for their exact days');

  // 3. Any range on the calendars: the days are asked as "custom" once the range is whole.
  const from = shiftDayKey(today, -45), to = shiftDayKey(today, -10);
  await clickPill('Sana tanlash');
  await wait(`Boolean(document.querySelector(${js(filter + ' .date-range-custom')}))`);
  await pickDay(browser, rangeEnd('from'), from);
  await pickDay(browser, rangeEnd('to'), to);
  await waitFor({ period: 'custom', start_date: from, end_date: to });
  assert.deepEqual(await pressed(), ['Sana tanlash']);
  assert.equal(await caption(), rangeLabel(from, to));
  await screenshot('01-bosh-sahifa-ixtiyoriy-oraliq.png');
  console.log('PASS a range picked on the calendars is asked as custom dates');

  // 4. The calendars do not offer the future or an end before the start.
  const disabled = await browser.evaluate(`(async () => {
    document.querySelector(${js(rangeEnd('to'))}).click();
    await new Promise(resolve => setTimeout(resolve, 100));
    const grid = document.querySelector('.custom-datepicker-wrapper [data-month]');
    const before = grid.querySelector('[data-day=${js(shiftDayKey(from, -1))}]');
    const after = grid.querySelector('[data-day=${js(shiftDayKey(today, 1))}]');
    const result = { before: before ? before.disabled : null, after: after ? after.disabled : null };
    document.body.click();
    return result;
  })()`);
  assert.notEqual(disabled.before, false, 'A day before the start cannot end the range');
  assert.notEqual(disabled.after, false, 'A future day cannot end the range');
  await browser.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await delay(100);
  console.log('PASS the calendars only offer days that make a range');

  // 5. A range longer than the server answers is explained and never sent.
  const asked = (await requests()).length;
  const tooEarly = shiftDayKey(to, -740);
  await pickDay(browser, rangeEnd('from'), tooEarly);
  await wait(`document.querySelector(${js(filter + ' [role="alert"]')})?.textContent.includes('731 kun')`);
  await delay(200);
  assert.equal((await requests()).length, asked, 'A refused range is never sent');
  await screenshot('02-bosh-sahifa-uzun-oraliq-rad.png');
  await pickDay(browser, rangeEnd('from'), shiftDayKey(to, -700));
  await waitFor({ period: 'custom', start_date: shiftDayKey(to, -700), end_date: to });
  assert.equal(await browser.evaluate(`document.querySelector(${js(filter + ' [role="alert"]')})`), null);
  console.log('PASS a range the server would refuse is caught before asking');

  // 6. The built-in periods keep their server names, and the chosen pill stays marked even on a
  // day when another pill covers the same days (the 1st: "Bugun"; the 7th: "7 kun").
  await clickPill('Shu oy');
  await waitFor({ period: 'this_month' });
  assert.equal(await browser.evaluate(`Boolean(document.querySelector(${js(filter + ' .date-range-custom')}))`), false);
  assert.deepEqual(await pressed(), ['Shu oy']);
  await screenshot('05-shu-oy-tanlangan.png');
  await clickPill('7 kun');
  await waitFor({ period: 'this_week' });
  assert.deepEqual(await pressed(), ['7 kun']);
  await clickPill('Shu yil');
  await waitFor({ period: 'this_year' });
  console.log('PASS Bugun, 7 kun, Shu oy and Shu yil keep their server periods');

  // 7. A phone: the pills wrap inside the screen and the page does not scroll sideways.
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await delay(300);
  await clickPill('Sana tanlash');
  await delay(200);
  const fits = await browser.evaluate(`(() => {
    const box = document.querySelector(${js(filter)}).getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
  })()`);
  assert.equal(fits, true);
  await screenshot('03-telefonda-davr-filtri.png', { width: 390, height: 844, view: filter });
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('PASS on a phone the filter stays inside the screen');

  // 8. The fast work desk has the same filter. Its "Kecha" used to ask for a period the server
  // does not know; now it asks for yesterday's day.
  await browser.evaluate(`localStorage.setItem('ilbi_workspace_mode:41', JSON.stringify('fast'))`);
  await browser.call('Page.navigate', { url: `${base}/dashboard` });
  await wait(`Boolean(document.querySelector('.work-desktop ${filter}.is-compact'))`);
  await waitFor({ period: 'today' });
  await clickPill('Kecha');
  await waitFor({ period: 'custom', start_date: yesterday.dateFrom, end_date: yesterday.dateTo });
  assert.deepEqual(await pressed(), ['Kecha']);
  assert.ok(!(await requests()).some(row => row.period === 'yesterday'), 'No request names a period the server refuses');
  await screenshot('04-tezkor-ish-stoli-davr-filtri.png');
  console.log('PASS the fast work desk asks for yesterday by its date');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
