// The till's USD sale in a real browser against the synthetic till API: the owner puts so'm
// goods in the cart, turns on "USD savdo", the grid, the lines and the total turn to dollars at
// the shop's rate (12 800), a price typed by hand converts, the sale goes out in dollars with the
// rate, the receipt names the rate, and the till is back in so'm for the next sale. Turning the
// mode off by hand gives back the so'm prices. Goods of a dollar category sell in dollars with
// the mode off too: alone as a dollar receipt, next to so'm goods as a second, dollar receipt.
// Set USD_SALE_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDiscountFixture } from './browser/discountFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.USD_SALE_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDiscountFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(`${plain(`document.querySelector(${js(selector)})?.innerText`)}.replace(/\\s+/g, ' ').trim()`);
  const total = () => browser.evaluate(plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`));
  const screenshot = async (name) => {
    if (!shots) return;
    await delay(200);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
  };
  const posted = () => browser.evaluate(`discountQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);
  const product = name => browser.evaluate(`[...document.querySelectorAll('.glass-card.interactive')].find(node => node.textContent.includes(${js(name)})).click()`);
  const toggle = () => browser.evaluate(`document.querySelector('[data-testid="pos-usd-sale"]').click()`);
  const setPrice = (index, value) => browser.evaluate(`(() => {
    const input = [...document.querySelectorAll('input[data-api-field="customPrice"]')][${index}];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  await browser.call('Page.navigate', { url: `${base}/login` });
  await wait(`document.readyState === 'complete'`);
  await browser.evaluate(`(() => {
    Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key));
    sessionStorage.setItem('discountQA.role', 'owner');
  })()`);
  await browser.call('Page.navigate', { url: `${base}/pos` });
  await wait(`document.querySelectorAll('.glass-card.interactive').length === 2 && Boolean(document.querySelector('[data-testid="pos-usd-sale"]'))`);
  await product('Olma 1 kg');
  await product('Olma 1 kg');
  await product('Asal 0.5 kg');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '45 000 UZS'`);

  // 1. On: the grid, the lines and the total are in dollars at 12 800.
  await toggle();
  await wait(`Boolean(document.querySelector('[data-testid="pos-usd-banner"]'))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="pos-usd-sale"]').getAttribute('aria-pressed')`), 'true');
  assert.match(await text('[data-testid="pos-usd-banner"]'), /USD savdo: 1 USD = 12 800 UZS/);
  // 2 × $0.78 + $1.95
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '$3.51'`);
  assert.ok((await text('.pos-product-grid')).includes('$0.78'), 'the grid shows dollar prices');
  await product('Olma 1 kg');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '$4.29'`);
  await setPrice(1, '2');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '$4.34'`);
  await screenshot('01-usd-savdo-savat.png');
  console.log('PASS the cart turns to dollars at the shop rate, a typed price is in dollars');

  // 2. Off by hand: the so'm prices come back; a typed price converts back at the same rate.
  await toggle();
  await wait(`!document.querySelector('[data-testid="pos-usd-banner"]')`);
  assert.equal(await total(), '55 600 UZS', '3 × 10 000 + 25 600');
  await toggle();
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '$4.34'`);

  // 3. The sale goes out in dollars with the rate; the receipt names it; the till is back in so'm.
  await browser.evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.includes('To‘lovga O‘tish')).click()`);
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  assert.ok((await text('dialog[open]')).includes('To‘lovni qabul qilish (USD, 1 USD = 12 800 UZS)'));
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`discountQA.sales.length === 1`);
  const [sent] = await posted();
  assert.equal(sent.currency, 'USD');
  assert.equal(sent.usd_rate, '12800');
  assert.deepEqual(sent.items.map(item => [item.product_variant_id, item.quantity, item.unit_price]), [[61, 3, 0.78], [62, 1, 2]]);
  assert.deepEqual(sent.promotions, []);
  await wait(`Boolean(document.querySelector('#printable-pos-receipt [data-testid="receipt-usd-rate"]'))`);
  assert.match(await text('#printable-pos-receipt'), /USD savdo, kurs: 1 USD = 12 800 UZS/);
  await screenshot('02-usd-chek.png');
  assert.equal(await browser.evaluate(`localStorage.getItem('ilbi_account_draft:41:7:pos_usd_sale')`), 'null', 'the next sale starts in so‘m');
  await browser.evaluate(`[...document.querySelectorAll('dialog[open] button')].find(node => node.textContent.trim() === 'Yopish').click()`);
  await wait(`!document.querySelector('[data-testid="pos-usd-banner"]') && document.querySelector('[data-testid="pos-usd-sale"]').getAttribute('aria-pressed') === 'false'`);
  await product('Olma 1 kg');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '10 000 UZS'`);
  console.log('PASS the sale goes out in dollars with the rate and the till returns to so‘m');

  // 4. Goods of a dollar category always sell in dollars, the mode off: alone they are a dollar receipt.
  await browser.evaluate(`(() => {
    Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key));
    sessionStorage.setItem('discountQA.dollarGoods', '1');
  })()`);
  await browser.call('Page.navigate', { url: `${base}/pos` });
  await wait(`document.querySelectorAll('.glass-card.interactive').length === 3`);
  assert.ok(!(await text('.pos-product-grid')).includes('UZS narxi kerak'), 'dollar goods are on sale');
  await product('Kamera');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '$48.00'`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="pos-usd-sale"]').getAttribute('aria-pressed')`), 'false');
  await browser.evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.includes('To‘lovga O‘tish')).click()`);
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  assert.ok((await text('dialog[open]')).includes('To‘lovni qabul qilish (USD)'));
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`discountQA.sales.length === 2`);
  const alone = (await posted()).at(-1);
  assert.equal(alone.currency, undefined, 'no USD sale asked: the goods are in dollars themselves');
  assert.deepEqual(alone.items.map(item => [item.product_variant_id, item.unit_price]), [[63, 48]]);
  assert.deepEqual(await browser.evaluate(`discountQA.sales.slice(1).map(sale => [sale.currency, sale.total_amount, Boolean(sale.receipt_snapshot.usd_sale)])`), [['USD', '48.00', false]]);
  await browser.evaluate(`[...document.querySelectorAll('dialog[open] button')].find(node => node.textContent.trim() === 'Yopish').click()`);
  await wait(`!document.querySelector('dialog[open]')`);
  console.log('PASS dollar goods alone make a dollar receipt without «USD savdo»');

  // 5. Next to so'm goods: two receipts, one in each currency; a receipt discount waits for one currency.
  await product('Kamera');
  await product('Olma 1 kg');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '10 000 UZS'`);
  assert.match(await text('body'), /Valyuta \(USD\): \$48\.00/);
  await browser.evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.includes('To‘lovga O‘tish')).click()`);
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  assert.ok((await text('dialog[open]')).includes('USD Tovarlar (1)'));
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`discountQA.sales.length === 4`);
  const both = (await posted()).at(-1);
  assert.equal(both.discount, undefined);
  assert.deepEqual(await browser.evaluate(`discountQA.sales.slice(2).map(sale => [sale.currency, sale.total_amount])`), [['USD', '48.00'], ['UZS', '10000.00']]);
  await wait(`(document.querySelector('dialog[open]')?.innerText || '').includes('2 ta chek')`);
  await screenshot('03-dollar-va-som-cheklari.png');
  console.log('PASS dollar and so‘m goods together make a dollar receipt and a so‘m receipt');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('usd sale: the till sells one receipt in dollars and comes back to so‘m');
} finally {
  await browser?.close();
  await server?.close();
}
