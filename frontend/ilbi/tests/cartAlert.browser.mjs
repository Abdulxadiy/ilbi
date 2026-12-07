// Carts emptied at the till without a sale (F-16) in a real browser against a synthetic API:
// clearing the cart reports every line it held; emptying it line by line reports each item at
// the most it reached; a sale reports nothing and starts afresh; a report the server could not
// take waits in the browser and goes with the same key on the next visit; the shop settings
// choose where the report goes and say when that target reaches no one; the owner's own chat
// is saved as "personal". Set CART_ALERT_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installCartAlertFixture } from './browser/cartAlertFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.CART_ALERT_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installCartAlertFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.cartAlertQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const alerts = () => browser.evaluate('cartAlertQA.alerts');
  const cart = () => browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').map(item => [item.variant.id, Number(item.quantity)])`);
  const outbox = () => browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart_alerts') || '[]')`);
  const screenshot = async (name) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const product = name => browser.evaluate(`(() => {
    const card = [...document.querySelectorAll('.glass-card.interactive')].find(node => node.textContent.includes(${js(name)}));
    if (!card) throw Error('Missing product ' + ${js(name)});
    card.click();
  })()`);
  // The button with this title on the cart line that names the product.
  const lineButton = (name, title) => browser.evaluate(`(() => {
    const selector = 'button[title=' + ${js(js(title))} + ']';
    const button = [...document.querySelectorAll(selector)].find(node => {
      let line = node;
      while (line.parentElement && line.parentElement.querySelectorAll(selector).length === 1) line = line.parentElement;
      return line.textContent.includes(${js(name)});
    });
    if (!button) throw Error('Missing ' + ${js(title)} + ' for ' + ${js(name)});
    button.click();
  })()`);
  const openPos = async () => {
    await browser.call('Page.navigate', { url: `${base}/pos` });
    await wait(`document.querySelectorAll('.glass-card.interactive').length === 2`);
  };
  const clearCart = async () => {
    await click('button', 'Tozalash');
    await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Savatdagi barcha tovarlarni')`);
  };

  // A fresh browser: no cart, nothing queued, the server's settings at their default.
  await browser.call('Page.navigate', { url: `${base}/login` });
  await wait(`document.readyState === 'complete'`);
  await browser.evaluate(`(() => { Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key)); sessionStorage.clear(); })()`);

  // 1. Clearing the cart reports every line, with the till's prices.
  await openPos();
  await product('Qoralama mahsuloti');
  await product('Qoralama mahsuloti');
  await product('Choy 100 g');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 2`);
  assert.deepEqual(await cart(), [[51, 2], [52, 1]]);
  await screenshot('01-kassa-savatda-tovarlar.png');
  await clearCart();
  await screenshot('02-kassa-savatni-tozalash-tasdiqlash.png');
  await click('dialog[open] button', 'Ha, tozalash');
  await wait(`cartAlertQA.alerts.length === 1`);
  let [report] = await alerts();
  assert.equal(report.reason, 'cleared');
  assert.match(report.client_key, /^[0-9a-f-]{36}$/);
  assert.deepEqual(report.items, [
    { product_variant_id: 51, quantity: 2, unit_price: 10000 },
    { product_variant_id: 52, quantity: 1, unit_price: 18000 },
  ]);
  assert.deepEqual(await cart(), []);
  assert.deepEqual(await outbox(), [], 'Nothing waits once the server has it');
  console.log('PASS clearing the cart reports every line once');

  // 2. Emptying it line by line: the item is reported at the most it reached.
  for (let i = 0; i < 3; i++) await product('Qoralama mahsuloti');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[0]?.quantity == 3`);
  await lineButton('Qoralama mahsuloti', '1 taga kamaytirish');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[0]?.quantity == 2`);
  assert.equal((await alerts()).length, 1, 'Taking one off is not a report');
  await lineButton('Qoralama mahsuloti', 'Savatdan o‘chirish');
  await wait(`cartAlertQA.alerts.length === 2`);
  report = (await alerts())[1];
  assert.equal(report.reason, 'emptied');
  assert.deepEqual(report.items, [{ product_variant_id: 51, quantity: 3, unit_price: 10000 }]);
  console.log('PASS emptying the cart line by line reports what it held');

  // 3. A sale reports nothing, not even a line taken off before it, and starts afresh.
  await product('Qoralama mahsuloti');
  await product('Choy 100 g');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 2`);
  await lineButton('Choy 100 g', 'Savatdan o‘chirish');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 1`);
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] form button[type="submit"]'))`);
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`document.body.textContent.includes('Sotuv muvaffaqiyatli amalga oshirildi')`);
  assert.deepEqual(await cart(), []);
  assert.equal((await alerts()).length, 2, 'A sale is not a report');
  assert.deepEqual(await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart_watch') || 'null')`), []);
  await browser.evaluate(`document.querySelector('dialog[open]')?.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await wait(`!document.querySelector('dialog[open]')`);
  await product('Choy 100 g');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 1`);
  await lineButton('Choy 100 g', 'Savatdan o‘chirish');
  await wait(`cartAlertQA.alerts.length === 3`);
  assert.deepEqual((await alerts())[2].items, [{ product_variant_id: 52, quantity: 1, unit_price: 18000 }], 'The sold item is not in the next report');
  console.log('PASS a sale reports nothing and the next cart starts afresh');

  // 4. The server cannot take it: the report waits in the browser and goes on the next visit.
  await browser.evaluate(`sessionStorage.setItem('cartAlertQA.fail', '1')`);
  await product('Choy 100 g');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 1`);
  await clearCart();
  await click('dialog[open] button', 'Ha, tozalash');
  await wait(`sessionStorage.getItem('cartAlertQA.fail') === '0'`);
  await delay(200);
  const waiting = await outbox();
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].reason, 'cleared');
  assert.equal((await alerts()).length, 3);
  await openPos();
  await wait(`cartAlertQA.alerts.length === 4`);
  assert.equal((await alerts())[3].client_key, waiting[0].client_key, 'The same key, so the server keeps one record');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart_alerts') || '[]').length === 0`);
  const posts = await browser.evaluate(`cartAlertQA.requests.filter(row => row.path === '/api/v1/sales/cart-alerts/').length`);
  assert.equal(posts, 1, 'One send on the next visit, nothing more');
  console.log('PASS a report the server could not take is sent on the next visit with the same key');

  // 5. The settings: where the report goes, a hint when that reaches no one, saved on its own.
  await browser.call('Page.navigate', { url: `${base}/services` });
  await wait(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Telegram va bildirishnomalar'))`);
  await click('button', 'Telegram va bildirishnomalar');
  await wait(`Boolean(document.querySelector('[data-testid="cart-alert-settings"] [role="radio"]'))`);
  const checked = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="cart-alert-settings"] [role="radio"][aria-checked="true"]')].map(node => node.textContent.trim())`);
  assert.equal((await checked()).length, 1);
  assert.match((await checked())[0], /^Yuborilmasin/);
  // The daily report already goes to the owner's own chat: that choice shows as chosen.
  const personal = await browser.evaluate(`(() => {
    const group = document.querySelector('[aria-labelledby="services-1-kunlik-yigma-hisobot-label"]');
    return [...group.children].find(node => node.textContent.includes('Faqat Shaxsiy Chatga')).getAttribute('style');
  })()`);
  assert.match(personal, /2px solid var\(--primary\)/);
  await click('[data-testid="cart-alert-settings"] [role="radio"]', 'Ikkalasiga ham');
  await wait(`document.querySelector('[data-testid="cart-alert-settings"]').textContent.includes('@ilbi_bot bilan bog‘lanmagan')`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="cart-alert-settings"]').textContent.includes('Guruh yoki kanal IDsi saqlanmagan')`), false);
  await browser.evaluate(`document.querySelector('[data-testid="cart-alert-settings"]').scrollIntoView({ block: 'center' })`);
  await screenshot('03-sozlama-tolovsiz-savat-xabari.png');
  await click('[data-testid="cart-alert-settings"] button', 'Savat xabarini saqlash');
  await wait(`cartAlertQA.settings?.cart_alert_target === 'both'`);
  const patch = await browser.evaluate(`cartAlertQA.requests.filter(row => row.path === '/api/v1/sales/pos-settings/' && row.method === 'PATCH').map(row => row.body)`);
  assert.deepEqual(patch, [{ cart_alert_target: 'both' }]);
  await wait(`document.querySelector('[data-testid="cart-alert-settings"] button.btn-primary')?.disabled === true`);
  console.log('PASS the shop chooses where the report goes, with a hint when it reaches no one');

  // The main save keeps "Faqat Shaxsiy Chatga" as the server's "personal".
  await click('button', 'Telegram Sozlamalarini Saqlash');
  await wait(`cartAlertQA.tenantPatches.length === 1`);
  const saved = (await browser.evaluate('cartAlertQA.tenantPatches'))[0];
  assert.equal(saved.daily_report_target, 'personal');
  console.log('PASS the owner’s own chat is saved as "personal"');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('cart alerts: clear, empty line by line, sale, queued retry, settings and the personal target work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
