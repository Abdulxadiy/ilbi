// "Eski savdolar" (Savdo → Eski savdolar) in a real browser against a synthetic API: the totals and the
// rows of the archive, the filters sent to the server, one receipt with its lines and payments, and a
// .json file of receipts sent in parts of 1000. Set LEGACY_SALES_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installLegacySalesFixture } from './browser/legacySalesFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.LEGACY_SALES_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 1000, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installLegacySalesFixture.toString()})()` });
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  };
  const text = selector => browser.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ')`);
  const shot = async name => {
    if (!shots) return;
    const { data } = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(data, 'base64'));
  };

  // 1. All days by default, with the totals per currency and the returns.
  await browser.call('Page.navigate', { url: `${base}/sales/archive` });
  await wait(`document.querySelectorAll('[data-testid="legacy-sale-row"]').length === 2`);
  assert.deepEqual((await browser.evaluate(`legacyQA.requests[0].params`)), { page: '1', page_size: '20' });
  assert.match(await text('[data-testid="legacy-total-UZS"]'), /150 000 UZS 1 ta chek/);
  assert.match(await text('[data-testid="legacy-total-USD"]'), /\$120\.00 1 ta chek/);
  assert.match(await text('[data-testid="legacy-returns"]'), /40 000 UZS 1 ta chekda qaytarish bor/);
  assert.match(await text('[data-testid="legacy-sale-row"]'), /1002 ?qaytarilgan Kassir 1 Dilnoza 2 5 000 UZS 150 000 UZS/);
  assert.equal(await browser.evaluate(`document.title`), 'Eski savdolar — ILBI');
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('.sidebar .item.active, nav .item.active')].map(node => node.textContent.trim())`), ['Eski savdolar'],
    'only the archive is lit in the menu, not the sales history above it');
  await shot('eski-savdolar.png');
  console.log('PASS the archive lists all days with totals');

  // 2. The search reaches the server.
  await browser.evaluate(`(() => { const input = document.querySelector('input[aria-label="Eski cheklardan qidirish"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'telefon');
    input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(`document.querySelectorAll('[data-testid="legacy-sale-row"]').length === 1 && legacyQA.requests.at(-1).params.search === 'telefon'`);
  console.log('PASS the search is asked from the server');

  // 3. A receipt opens with its lines, returns and payments.
  await browser.evaluate(`(() => { const input = document.querySelector('input[aria-label="Eski cheklardan qidirish"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(`document.querySelectorAll('[data-testid="legacy-sale-row"]').length === 2`);
  await browser.evaluate(`document.querySelector('[data-testid="legacy-sale-row"]').click()`);
  await wait(`document.querySelectorAll('[data-testid="legacy-sale-line"]').length === 2`);
  const detail = await text('[data-testid="legacy-sale-detail"]');
  assert.match(detail, /Zaryadka 20W Qaytarilgan: 1 dona 4801 2 dona 45 000 UZS 5 000 UZS 85 000 UZS/);
  assert.match(detail, /Naqd: 160 000 UZS · qaytim 10 000 UZS/);
  assert.match(detail, /Qaytarilgan: 40 000 UZS Jami: 150 000 UZS/);
  await shot('eski-chek.png');
  await browser.evaluate(`document.querySelector('dialog[open] button[aria-label]')?.click()`);
  await wait(`!document.querySelector('[data-testid="legacy-sale-detail"]')`);
  console.log('PASS a receipt opens with its lines and payments');

  // 4. A file of 2 500 receipts goes in three parts.
  await browser.evaluate(`(() => {
    const receipts = Array.from({ length: 2500 }, (_, i) => ({ source_id: 'x' + i, sold_at: '2025-01-01T10:00:00+05:00', items: [] }));
    const input = document.querySelector('input[aria-label="Eski cheklar fayli"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([JSON.stringify({ receipts })], 'eski.json', { type: 'application/json' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(`legacyQA.imported.length === 3`);
  assert.deepEqual(await browser.evaluate(`legacyQA.imported`), [1000, 1000, 500]);
  await wait(`document.body.innerText.replace(/\\s+/g, ' ').includes('2 500 ta chek qo‘shildi')`);
  console.log('PASS a receipts file is sent in parts of 1000');
  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
