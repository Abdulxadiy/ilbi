// The Inventory page must ask the server for one page of transfers and batches,
// never for the whole list: the synthetic server refuses a request without ?page=.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  browser = await launchBrowser({ width: 1366, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/inventory` });
  const wait = async expression => {
    for (let i = 0; i < 200; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  };
  const tab = text => browser.evaluate(`[...document.querySelectorAll('.tab-strip button')].find(node => node.textContent.includes(${JSON.stringify(text)})).click()`);
  const pageButton = number => browser.evaluate(`[...document.querySelectorAll('button')].filter(node => node.textContent.trim() === '${number}').at(-1).click()`);
  // React's development StrictMode mounts a panel twice, so a repeated identical request counts once.
  const queries = path => browser.evaluate(`authQA.requests.filter(row => row.path === '/api/v1/inventory/${path}/').map(row => row.query).filter((query, index, all) => query !== all[index - 1])`);
  await wait('Boolean(document.querySelector(".tab-strip"))');

  await tab('Transferlar');
  await wait('document.querySelectorAll("article").length === 20');
  assert.equal(await browser.evaluate('[...document.querySelectorAll("h3")].some(node => node.textContent === "Transferlar (4 qabul kutilmoqda)")'), true, 'The waiting count comes from the server, not from the rows on screen');
  await pageButton(2);
  await wait('document.querySelectorAll("article").length === 6');
  assert.deepEqual(await queries('transfers'), ['?page=1&page_size=20', '?page=2&page_size=20']);

  await tab('Partiyalar');
  await wait('document.querySelectorAll("table.data-table tbody tr").length === 25');
  assert.equal(await browser.evaluate('document.querySelector("p[role=status]").textContent'), 'Muddati o‘tgan: 5 partiya. 30 kun ichida tugaydi: 11 partiya.');
  assert.equal(await browser.evaluate('[...document.querySelectorAll(".tab-strip button")].find(node => node.textContent.includes("Transferlar")).textContent.trim()'), 'Transferlar4', 'The badge stays after leaving the tab');
  await pageButton(3);
  await wait('document.querySelectorAll("table.data-table tbody tr").length === 10');
  // Searching is the server's job and starts again from the first page.
  await browser.evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Partiya qidirish"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'P-01');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait('document.querySelectorAll("table.data-table tbody tr").length === 10 && document.querySelector("table.data-table tbody tr").textContent.includes("P-010")');
  assert.deepEqual(await queries('batches'), [
    '?status=all&page=1&page_size=25', '?status=all&page=3&page_size=25', '?status=all&search=P-01&page=1&page_size=25',
  ]);
  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('inventory lists: transfers and batches are read one page at a time');
} finally {
  await browser?.close();
  await server?.close();
}
