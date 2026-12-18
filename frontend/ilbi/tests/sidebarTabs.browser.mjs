// The side menu's tabs in a real browser against a synthetic API: the owner sees one tab's
// sections at a time (Savdo, Ombor va katalog, Hisobot va nazorat, Boshqaruv), the open page
// chooses its tab, a click on a tab switches it and is remembered, the search spans every tab,
// a folded section really hides its rows, and the compact menu shows the tabs as a column.
// The administrator gets the platform's tabs only. Set SIDEBAR_TABS_SHOTS to a folder to save
// screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installPlatformAlertsFixture } from './browser/platformAlertsFixture.js';

function installQuietShop() {
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const path = new URL(input, location.origin).pathname;
    const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/v1/sales/pos-settings/') return json({ sale_message_target: 'both', debt_message_target: 'both', can_manage: true, max_discount_percent: '10', can_give_discount: true, discount_limit_percent: null });
    if (path === '/api/v1/catalog/cards/scale/') return json({ prefixes: ['20', '21'], code_length: 5, items: [] });
    if (path.startsWith('/api/v1/workspace/') || path.startsWith('/api/v1/analytics/') || path.startsWith('/api/v1/sales/') || path.startsWith('/api/v1/tenants/current/telegram')) return json({ results: [], count: 0 });
    return previous(input, options);
  };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.SIDEBAR_TABS_SHOTS;
const js = value => JSON.stringify(value);
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 950 });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  };
  const shot = async name => {
    if (!shots) return;
    await delay(300);
    const result = await browser.call('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 300, height: 950, scale: 1 } });
    await writeFile(join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const shown = to => browser.evaluate(`(() => { const link = document.querySelector('.sidebar a[href="${to}"]'); return Boolean(link && link.getClientRects().length); })()`);
  const inPage = to => browser.evaluate(`Boolean(document.querySelector('.sidebar a[href="${to}"]'))`);
  const tabs = () => browser.evaluate(`[...document.querySelectorAll('.sidebar .nav-tab')].map(node => node.dataset.navTab + (node.getAttribute('aria-pressed') === 'true' ? '*' : ''))`);

  // ── The shop owner ──
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${js({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installQuietShop.toString()})()` });
  await browser.call('Page.navigate', { url: `${base}/catalog` });
  await wait(`Boolean(document.querySelector('.sidebar .nav-tab'))`);
  assert.deepEqual(await tabs(), ['sales', 'stock*', 'reports', 'manage'], 'the catalog page opens its own tab');
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('.sidebar .nav-tab-caption'))`), false, 'Katalog and Ombor headings name this tab');
  assert.ok(await browser.evaluate(`document.querySelector('.sidebar a[href="/dashboard"]').getBoundingClientRect().bottom <= document.querySelector('.sidebar .nav-tabs').getBoundingClientRect().top`), 'Ish stoli sits above the tabs');
  assert.ok(await shown('/catalog') && await shown('/inventory') && await shown('/suppliers'));
  assert.ok(!(await shown('/pos')) && !(await shown('/debts')) && !(await shown('/employees')), 'other tabs are hidden');
  assert.ok(await inPage('/pos'), 'hidden links stay in the page');
  assert.ok(await shown('/dashboard') && await shown('/profile'), 'Ish stoli and the help corner always show');
  assert.equal(await browser.evaluate(`document.querySelectorAll('.sidebar .nav-section:not([hidden]) .nav-section-label').length`), 2, 'a tab of two sections keeps their headings');
  await shot('1-ombor-va-katalog');

  await browser.evaluate(`document.querySelector('.sidebar [data-nav-tab="sales"]').click()`);
  await wait(`document.querySelector('.sidebar [data-nav-tab="sales"]').getAttribute('aria-pressed') === 'true'`);
  assert.ok(await shown('/pos') && await shown('/sales') && await shown('/debts') && await shown('/sales/archive'));
  assert.ok(!(await shown('/catalog')));
  assert.equal(await browser.evaluate(`document.querySelectorAll('.sidebar .nav-section:not([hidden]) .nav-section-label').length`), 0, 'a tab of one section needs no heading');
  assert.equal(await browser.evaluate(`document.querySelector('.sidebar .nav-tab-caption').textContent`), 'Savdo', 'the tab is named under the icons');
  assert.equal(await browser.evaluate(`localStorage.getItem('ilbi_nav_tab')`), 'sales');
  await shot('2-savdo');

  await browser.evaluate(`document.querySelector('.sidebar [data-nav-tab="manage"]').click()`);
  await wait(`document.querySelector('.sidebar [data-nav-tab="manage"]').getAttribute('aria-pressed') === 'true'`);
  assert.ok(await shown('/employees') && await shown('/services'));
  // A page of another tab moves the menu there.
  await browser.evaluate(`document.querySelector('.sidebar a[href="/employees"]').click()`);
  await browser.evaluate(`history.pushState({}, '', '/history'); dispatchEvent(new PopStateEvent('popstate'))`);
  await wait(`document.querySelector('.sidebar [data-nav-tab="reports"]').getAttribute('aria-pressed') === 'true'`);
  assert.ok(await shown('/history'));

  // The arrow keys move between tabs.
  await browser.evaluate(`document.querySelector('.sidebar .nav-tab.active').focus()`);
  await browser.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await wait(`document.querySelector('.sidebar [data-nav-tab="manage"]').getAttribute('aria-pressed') === 'true' && document.activeElement.dataset.navTab === 'manage'`);

  // The search finds pages of every tab and hides the tabs meanwhile.
  await browser.evaluate(`(() => {
    const input = document.querySelector('.sidebar .search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'nasiya');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(`!document.querySelector('.sidebar .nav-tab')`);
  assert.ok(await shown('/debts'), 'a page of a hidden tab is found');
  await browser.evaluate(`(() => {
    const input = document.querySelector('.sidebar .search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(`Boolean(document.querySelector('.sidebar .nav-tab'))`);

  // A folded section hides its rows (it used to stay open).
  await browser.evaluate(`history.pushState({}, '', '/dashboard'); dispatchEvent(new PopStateEvent('popstate'))`);
  await browser.evaluate(`document.querySelector('.sidebar [data-nav-tab="stock"]').click()`);
  await wait(`document.querySelector('.sidebar [data-nav-tab="stock"]').getAttribute('aria-pressed') === 'true'`);
  await browser.evaluate(`document.querySelector('.sidebar .nav-section-catalog .nav-section-label').click()`);
  await wait(`document.querySelector('.sidebar .nav-section-catalog .nav-section-items').hidden`);
  assert.ok(!(await shown('/catalog')) && await shown('/inventory'), 'the folded Katalog rows are gone, Ombor stays');
  await browser.evaluate(`document.querySelector('.sidebar .nav-section-catalog .nav-section-label').click()`);
  await wait(`!document.querySelector('.sidebar .nav-section-catalog .nav-section-items').hidden`);

  // The compact menu shows the tabs as a column of icons inside the panel.
  await browser.evaluate(`document.querySelector('.sidebar .sidebar-toggle-btn').click()`);
  await wait(`document.querySelector('.sidebar').classList.contains('collapsed')`);
  await delay(400);
  const compact = await browser.evaluate(`(() => {
    const panel = document.querySelector('.sidebar').getBoundingClientRect();
    const boxes = [...document.querySelectorAll('.sidebar .nav-tab')].map(node => node.getBoundingClientRect());
    return { inside: boxes.every(box => box.left >= panel.left && box.right <= panel.right), column: boxes.every((box, i) => !i || box.top > boxes[i - 1].top), caption: Boolean(document.querySelector('.sidebar .nav-tab-caption')) };
  })()`);
  assert.deepEqual(compact, { inside: true, column: true, caption: false });
  await shot('3-ixcham');
  await browser.evaluate(`document.querySelector('.sidebar .sidebar-toggle-btn').click()`);

  // ── The administrator: only the platform's own tabs ──
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${js({ role: 'platform_admin' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPlatformAlertsFixture.toString()})()` });
  await browser.call('Page.navigate', { url: `${base}/dashboard` });
  await wait(`document.body.innerText.includes('Platforma boshqaruvi')`);
  const adminTabs = await tabs();
  assert.ok(adminTabs.every(tab => ['platform', 'reports', 'manage'].includes(tab.replace('*', ''))), `admin tabs: ${adminTabs}`);
  assert.ok(!(await inPage('/pos')), 'no shop pages for the administrator');
  await shot('4-admin');
  console.log('PASS side menu tabs: one tab at a time, the page picks its tab, choice remembered, search spans tabs, folding hides, compact column, admin tabs');
} finally {
  await browser?.close();
  await server?.close();
}
