// Search inside the platform in a real browser against a synthetic API: the administrator types
// "zaxira" in the side menu's search box and lands on the "Zaxira nusxa holati" card of the
// platform settings, scrolled to and lit up; Enter opens the first answer; the shop owner finds
// the till's discount limit on the settings' receipt tab and the shop's own records (products,
// customers) under the places; Ctrl+K puts the cursor in the box. Set PLATFORM_SEARCH_SHOTS to a
// folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installPlatformAlertsFixture } from './browser/platformAlertsFixture.js';

// The shop's records and settings the pages ask for; everything else goes to the fixtures below.
function installSearchFixture() {
  window.searchQA = { requests: [] };
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (path.startsWith('/api/')) window.searchQA.requests.push(path + url.search);
    if (path === '/api/v1/workspace/search/') {
      const q = url.searchParams.get('q').toLowerCase();
      const rows = [
        { id: 51, type: 'product', title: 'Chegirmali choy · 100 g', subtitle: '4780001', url: '/catalog', search: 'Chegirmali choy' },
        { id: 11, type: 'customer', title: 'Chegirma Aziz', subtitle: '+998901112233', url: '/debts', search: '+998901112233' },
      ];
      return json({ results: rows.filter(row => row.title.toLowerCase().includes(q)) });
    }
    if (path === '/api/v1/sales/pos-settings/') return json({ sale_message_target: 'both', debt_message_target: 'both', can_manage: true, owner_telegram_linked: false, telegram_group_set: false, max_discount_percent: '10', can_give_discount: true, discount_limit_percent: null });
    if (path === '/api/v1/catalog/cards/scale/') return json({ prefixes: ['20', '21'], code_length: 5, items: [] });
    if (path.startsWith('/api/v1/workspace/') || path.startsWith('/api/v1/analytics/') || path.startsWith('/api/v1/sales/') || path.startsWith('/api/v1/tenants/current/telegram')) return json({ results: [], count: 0 });
    return previous(input, options);
  };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.PLATFORM_SEARCH_SHOTS;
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
    await delay(250);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const type = async text => {
    await browser.evaluate(`(() => {
      const input = document.querySelector('.sidebar .search input');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(text)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  };
  const key = async (name, code, extra = {}) => {
    await browser.call('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: code === 'Enter' ? 13 : code === 'KeyK' ? 75 : 0, ...extra });
    await browser.call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, ...extra });
  };
  const hits = () => browser.evaluate(`[...document.querySelectorAll('.sidebar [data-place]')].map(node => node.dataset.place)`);

  // ── The administrator ──
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${js({ role: 'platform_admin' })})` });
  const alerts = await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPlatformAlertsFixture.toString()})()` });
  await browser.call('Page.navigate', { url: `${base}/dashboard` });
  await wait(`Boolean(document.querySelector('.sidebar .search input')) && document.body.innerText.includes('Platforma boshqaruvi')`);
  await type('zaxira');
  await wait(`document.querySelectorAll('.sidebar [data-place]').length >= 2`);
  const adminHits = await hits();
  assert.equal(adminHits[0], 'admin-backup-status', `first answer: ${adminHits}`);
  assert.ok(adminHits.includes('admin-centre-backup'));
  assert.ok(!adminHits.some(id => !id.startsWith('admin-')), 'only the administrator’s own places');
  assert.ok(!(await browser.evaluate(`window.authQA.requests.some(row => row.path.includes('/workspace/'))`)), 'the administrator never asks for shop records');
  assert.match(await browser.evaluate(`document.querySelector('.sidebar [data-place="admin-backup-status"]').textContent`), /Zaxira nusxa holati.*Xizmatlar va sozlamalar › Platforma bildirishnomalari/);
  await shot('1-admin-zaxira-natijalar');
  await browser.evaluate(`document.querySelector('.sidebar [data-place="admin-backup-status"]').click()`);
  await wait(`location.pathname === '/services' && Boolean(document.querySelector('[data-search-anchor="platform-backup"][data-search-spotlight]'))`);
  assert.equal(await browser.evaluate(`document.querySelector('.sidebar .search input').value`), '', 'the box empties after a result is opened');
  // The card is scrolled into view (smoothly, so give it a moment).
  await wait(`(() => { const box = document.querySelector('[data-search-anchor="platform-backup"]').getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; })()`);
  await shot('2-admin-zaxira-karta');

  // Enter opens the best answer; a card on the start page is found too, in Cyrillic.
  await type('сервер ҳолати');
  await wait(`document.querySelector('.sidebar [data-place]')?.dataset.place === 'admin-centre-health'`);
  await key('Enter', 'Enter');
  await wait(`location.pathname === '/dashboard' && Boolean(document.querySelector('[data-search-anchor="centre-health"][data-search-spotlight]'))`);

  // From the platform settings to a shop's own settings tab.
  await type('telegram guruh');
  await wait(`Boolean(document.querySelector('.sidebar [data-place="services-telegram"]'))`);
  await browser.evaluate(`document.querySelector('.sidebar [data-place="services-telegram"]').click()`);
  // The shop scope opens (with no shop chosen yet it asks for one).
  await wait(`location.pathname === '/services' && /Sozlanayotgan do‘kon|do‘kon tanlang/.test(document.body.innerText) && !document.querySelector('[data-testid="platform-alerts"]')`);

  // Nothing found says so.
  await type('qwertyzz');
  await wait(`document.querySelector('.sidebar .search-status')?.textContent.includes('Hech narsa topilmadi')`);

  // ── The shop owner ──
  await browser.call('Page.removeScriptToEvaluateOnNewDocument', { identifier: alerts.identifier });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${js({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installSearchFixture.toString()})()` });
  await browser.call('Page.navigate', { url: `${base}/catalog` });
  await wait(`Boolean(document.querySelector('.sidebar .search input')) && document.querySelector('.sidebar .profile')?.textContent.includes('Do‘kon egasi')`);
  await type('chegirma');
  await wait(`Boolean(document.querySelector('.sidebar [data-place="services-discount-limit"]')) && document.querySelectorAll('.sidebar [data-testid="search-records"] a').length === 2`);
  const ownerHits = await hits();
  assert.ok(!ownerHits.some(id => id.startsWith('admin-')), 'a shop never sees the platform cards');
  assert.ok(await browser.evaluate(`window.searchQA.requests.some(row => row.startsWith('/api/v1/workspace/search/?q=chegirma'))`));
  await shot('3-dokon-chegirma-natijalar');
  await browser.evaluate(`document.querySelector('.sidebar [data-place="services-discount-limit"]').click()`);
  await wait(`location.pathname === '/services' && Boolean(document.querySelector('[data-search-anchor="services-discount-limit"][data-search-spotlight]'))`);
  assert.ok(await browser.evaluate(`document.body.innerText.includes('Chek va soliq sozlamalari')`), 'the receipt tab is open');
  await shot('4-dokon-chegirma-karta');

  // A record opens its page with the search the page already understands.
  await type('chegirma aziz');
  await wait(`[...document.querySelectorAll('.sidebar [data-testid="search-records"] a')].some(node => node.textContent.includes('Chegirma Aziz'))`);
  const link = await browser.evaluate(`[...document.querySelectorAll('.sidebar [data-testid="search-records"] a')].find(node => node.textContent.includes('Chegirma Aziz')).getAttribute('href')`);
  assert.equal(link, '/debts?workspace_search=%2B998901112233&workspace_id=11');

  // Ctrl+K puts the cursor in the box, also from a folded menu.
  await browser.evaluate(`document.activeElement?.blur()`);
  await key('k', 'KeyK', { modifiers: 2 });
  await wait(`document.activeElement === document.querySelector('.sidebar .search input')`);

  // A phone-sized screen keeps the results inside the drawer.
  await browser.resize(390, 844);
  await delay(200);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), true, 'no sideways scroll on a phone');
  console.log('platform search: admin and shop owner flows passed');
} finally {
  await browser?.close();
  await server?.close();
}
