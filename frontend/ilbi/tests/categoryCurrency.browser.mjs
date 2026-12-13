// Moving a dollar category to so'm at a typed rate, in a real browser against a synthetic API:
// the owner opens Kategoriyalarni boshqarish → Tahrirlash on a top-level dollar category, types
// the rate, sees the preview (count, stock value before/after, examples), confirms, and the page
// sends the rate and the previewed count. Goods with sales show the reasons and the button stays
// off. A subcategory has no such panel. Set CATEGORY_CURRENCY_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';

function installCurrencyShop() {
  const previous = window.fetch;
  window.currencyQA = { previews: [], posts: [], blocked: false };
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/v1/catalog/categories/') {
      return json([
        { id: 1, name: 'Sinov', kod: '01', currency: 'UZS', parent: null },
        { id: 7, name: 'Boshqa [02] (USD)', kod: '02', currency: 'USD', parent: null },
        { id: 9, name: 'Kameralar', kod: '03', currency: 'USD', parent: 7 },
      ]);
    }
    const conversion = path.match(/^\/api\/v1\/catalog\/currency-conversion\/(\d+)\/$/);
    if (conversion && (options.method || 'GET') === 'GET') {
      currencyQA.previews.push({ id: Number(conversion[1]), currency: url.searchParams.get('currency'), rate: url.searchParams.get('rate') });
      return json({
        category: 7, from: 'USD', to: 'UZS', rate: '12050', variants: 141, in_stock: 98, quantity: '1204',
        stock_value: '2407.64', stock_value_after: '29012062.00',
        examples: [{ name: '12v 10a blokpitanya', price: '8.00', price_after: '96400.00' }],
        blockers: currencyQA.blocked ? [{ reason: 'sotilgan (chek yoki B2B)', count: 2, examples: ['Kamera 4G', 'Adapter'] }] : [],
      });
    }
    if (conversion && options.method === 'POST') {
      currencyQA.posts.push({ id: Number(conversion[1]), body: JSON.parse(options.body) });
      return json({ category: 7, from: 'USD', to: 'UZS', rate: '12050', variants: 141, batches: 120, stocks: 141, movements: 300, cards: 0, price_history: 141, stock_value_before: '2407.64', stock_value_after: '29012062.00' });
    }
    if (path.startsWith('/api/v1/workspace/') || path.startsWith('/api/v1/analytics/') || path.startsWith('/api/v1/sales/')) return json({ results: [], count: 0 });
    return previous(input, options);
  };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.CATEGORY_CURRENCY_SHOTS;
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
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const clickText = (text, scope = 'document') => browser.evaluate(`(() => {
    const button = [...${scope}.querySelectorAll('button')].find(node => node.textContent.trim() === ${js(text)} && !node.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`);
  const editRow = name => browser.evaluate(`(() => {
    const rows = [...document.querySelectorAll('button[title$="ategoriyani tahrirlash"]')];
    const button = rows.find(node => node.parentElement.parentElement.textContent.includes(${js(name)}));
    if (!button) return false;
    button.click();
    return true;
  })()`);
  const typeRate = value => browser.evaluate(`(() => {
    const input = document.getElementById('category-conversion-rate');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  const panel = `document.querySelector('[data-testid="category-currency-conversion"]')`;

  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${js({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installCurrencyShop.toString()})()` });
  await browser.call('Page.navigate', { url: `${base}/catalog` });
  await wait(`Boolean(document.querySelector('[data-search-anchor="catalog-categories"]'))`);
  await browser.evaluate(`document.querySelector('[data-search-anchor="catalog-categories"]').click()`);
  await wait(`document.querySelectorAll('button[title$="ategoriyani tahrirlash"]').length >= 3`);

  // A subcategory inherits its parent's currency: no conversion panel there.
  assert.ok(await editRow('Kameralar'), 'the subcategory has an edit button');
  await wait(`document.body.textContent.includes('Kategoriyani Tahrirlash: Kameralar')`);
  assert.equal(await browser.evaluate(`Boolean(${panel})`), false, 'no conversion for a subcategory');

  // The top-level dollar category: preview, then convert.
  assert.ok(await editRow('Boshqa [02] (USD)'), 'the dollar category has an edit button');
  await wait(`Boolean(${panel})`);
  assert.ok(await browser.evaluate(`${panel}.textContent.includes('USD → UZS')`), 'the panel names the direction');
  assert.ok(await clickText('Hisoblab ko‘rish'), 'preview button');
  await wait(`${panel}.querySelector('[role="alert"]')?.textContent.includes('Kursni kiriting')`);
  assert.equal(await browser.evaluate('currencyQA.previews.length'), 0, 'no request without a rate');

  await typeRate('12 050');
  assert.ok(await clickText('Hisoblab ko‘rish'));
  await wait(`Boolean(document.querySelector('[data-testid="category-conversion-preview"]'))`);
  assert.deepEqual(await browser.evaluate('currencyQA.previews'), [{ id: 7, currency: 'UZS', rate: '12 050' }]);
  const previewText = await browser.evaluate(`document.querySelector('[data-testid="category-conversion-preview"]').textContent`);
  assert.match(previewText, /Tovarlar: 141/);
  assert.match(previewText, /\$2,407\.64/);
  assert.match(previewText, /29\s012\s062 UZS/);
  assert.match(previewText, /96\s400 UZS/);
  await shot('1-preview');

  assert.ok(await clickText('141 ta tovarni UZS ga o‘tkazish'), 'convert button is on');
  await wait(`Boolean(document.querySelector('.confirm-dialog-card'))`);
  assert.ok(await clickText('O‘tkazish', `document.querySelector('.confirm-dialog-card')`), 'confirm');
  await wait('currencyQA.posts.length === 1');
  assert.deepEqual(await browser.evaluate('currencyQA.posts[0]'), { id: 7, body: { currency: 'UZS', rate: '12050', expected_variants: 141, reason: '' } });
  await wait(`!${panel}`);

  // Goods with sales: the reasons are listed and the button stays off.
  await browser.evaluate('currencyQA.blocked = true');
  assert.ok(await editRow('Boshqa [02] (USD)'));
  await wait(`Boolean(${panel})`);
  await typeRate('12050');
  assert.ok(await clickText('Hisoblab ko‘rish'));
  await wait(`Boolean(document.querySelector('[data-testid="category-conversion-preview"]'))`);
  assert.ok(await browser.evaluate(`document.querySelector('[data-testid="category-conversion-preview"]').textContent.includes('2 ta sotilgan (chek yoki B2B): Kamera 4G, Adapter')`), 'blockers are listed');
  assert.equal(await clickText('141 ta tovarni UZS ga o‘tkazish'), false, 'the button is off while goods are blocked');
  await shot('2-blocked');
  assert.equal(await browser.evaluate('currencyQA.posts.length'), 1);
  assert.deepEqual(browser.errors, [], browser.errors.join('\n'));
  console.log('category currency conversion: ok');
} finally {
  await browser?.close();
  await server?.close();
}
