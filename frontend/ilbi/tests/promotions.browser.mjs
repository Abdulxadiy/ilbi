// Till promotions (F-11) in a real browser against a synthetic API: a "2 + 1" gift and 20% off
// one product. The till suggests the unit that makes the gift, shows what each promotion took
// off the line, counts the cashier's discount from the promotion price, and sends back exactly
// the promotions it showed; when a promotion changes meanwhile the server refuses the sale with
// 409 and the till shows the new figures for the cashier to confirm. The receipt, the public
// page, the shift and its Z-report list what promotions took off, and the "Aksiyalar" page
// creates, stops and deletes them. Set PROMOTION_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installPromotionFixture } from './browser/promotionFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.PROMOTION_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPromotionFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.promotionsQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(`${plain(`document.querySelector(${js(selector)})?.innerText`)}.replace(/\\s+/g, ' ').trim()`);
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)}) || node.getAttribute('aria-label') === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const exists = selector => browser.evaluate(`${live(selector)}.length > 0`);
  const type = async (label, value) => {
    await browser.evaluate(`(() => {
      const input = ${live('input')}.find(node => node.getAttribute('aria-label') === ${js(label)});
      if (!input) throw Error('Missing field ' + ${js(label)});
      input.focus(); input.select();
    })()`);
    await browser.call('Input.insertText', { text: value });
  };
  const screenshot = async (name, { width = 1440, height = 900 } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    if (width !== 1440 || height !== 900) { await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await delay(250); }
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const setRole = async role => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`(() => {
      Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key));
      sessionStorage.setItem('promotionsQA.role', ${js(role)});
    })()`);
  };
  const openPos = async () => {
    await browser.call('Page.navigate', { url: `${base}/pos` });
    await wait(`document.querySelectorAll('.glass-card.interactive').length === 3`);
  };
  const product = name => browser.evaluate(`(() => {
    const card = [...document.querySelectorAll('.glass-card.interactive')].find(node => node.textContent.includes(${js(name)}));
    if (!card) throw Error('Missing product ' + ${js(name)});
    card.click();
  })()`);
  const cartCount = count => wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').reduce((sum, item) => sum + Number(item.quantity), 0) === ${count}`);
  const total = () => text('[data-testid="cart-total"]');
  const posted = () => browser.evaluate(`promotionsQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);
  const closeDialogs = async () => {
    for (let i = 0; i < 3 && await exists('dialog[open]'); i++) {
      await browser.evaluate(`[...document.querySelectorAll('dialog[open]')].at(-1).dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
      await delay(120);
    }
  };

  // 1. The till suggests the unit that makes the gift, and adds it.
  await setRole('owner');
  await openPos();
  await product('Olma 1 kg');
  await product('Olma 1 kg');
  await cartCount(2);
  await wait(`Boolean(document.querySelector('[data-testid="promotion-hints"]'))`);
  assert.equal(await text('[data-testid="promotion-hints"]'), '«2 + 1 Olma»: «Olma 1 kg» dan yana 1 dona qo‘shilsa, 1 donasi sovg‘a bo‘ladi. Qo‘shish');
  assert.equal(await total(), '20 000 UZS');
  await screenshot('01-kassa-aksiya-maslahati.png');
  await click('button', 'Aksiya: 1 dona qo‘shish');
  await cartCount(3);
  await wait(`Boolean(document.querySelector('[data-testid="line-promotion-61"]'))`);
  assert.equal(await text('[data-testid="line-promotion-61"]'), '1 dona sovg‘a — «2 + 1 Olma»');
  assert.equal(await text('[data-testid="cart-promotion-total"]'), 'Aksiyalar: −10 000 UZS');
  assert.equal(await total(), '20 000 UZS', '3 apples, one of them free');
  console.log('PASS the till suggests the unit that makes the gift and counts the gift off');

  // 2. A percent promotion on another line, and the cashier's discount off the promotion price.
  await product('Asal 0.5 kg');
  await product('Asal 0.5 kg');
  await cartCount(5);
  await wait(`Boolean(document.querySelector('[data-testid="line-promotion-62"]'))`);
  assert.equal(await text('[data-testid="line-promotion-62"]'), '«Asal haftaligi»: −20%');
  await wait(`${plain(`document.querySelector('[data-testid="cart-promotion-total"]')?.textContent`)} === 'Aksiyalar:−20 000 UZS'`);
  assert.equal(await total(), '60 000 UZS');
  await click('button', 'Asal 0.5 kg: chegirma berish');
  await wait(`Boolean(document.querySelector('input[aria-label="Asal 0.5 kg: chegirma qiymati"]'))`);
  await type('Asal 0.5 kg: chegirma qiymati', '10');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '56 000 UZS'`);
  assert.match(await text('[data-testid="cart-discount-summary"]'),
    /Aksiya va chegirmasiz: 80 000 UZS Aksiyalar: −20 000 UZS Chegirma: −4 000 UZS/);
  await screenshot('02-kassa-aksiya-va-chegirma.png');
  console.log('PASS a percent promotion comes off the line and the discount counts from the promotion price');

  // 3. The checkout and the sale: the request carries the promotions the till showed.
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="checkout-promotion"]'))`);
  assert.equal(await text('dialog[open] [data-testid="checkout-promotion"]'), 'Aksiyalar: −20 000 UZS');
  assert.equal(await text('dialog[open] [data-testid="checkout-total"]'), '56 000 UZS');
  await screenshot('03-tolov-oynasida-aksiya.png');
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`promotionsQA.sales.length === 1`);
  const [sent] = await posted();
  assert.deepEqual(sent.promotions, [
    { promotion: 5, name: '2 + 1 Olma', kind: 'gift', variant: 61, off: '10000.00', free_quantity: '1', percent: null },
    { promotion: 6, name: 'Asal haftaligi', kind: 'percent', variant: 62, off: '10000.00', free_quantity: null, percent: '20' },
  ]);
  const [sale] = await browser.evaluate('promotionsQA.sales');
  assert.equal(sale.total_amount, '56000.00', 'The server charged what the till showed');
  assert.equal(sale.promotion.amount, '20000.00');
  await wait(`Boolean(document.querySelector('#printable-pos-receipt'))`);
  const receipt = await text('#printable-pos-receipt');
  assert.match(receipt, /Olma 1 kg.*30 000 UZS.*Aksiya: 1 dona sovg‘a — «2 \+ 1 Olma»: −10 000 UZS/);
  assert.match(receipt, /Aksiya: «Asal haftaligi»: −20%: −10 000 UZS.*Chegirma 10%: −4 000 UZS/);
  assert.match(receipt, /Aksiya va chegirmasiz: 80 000 UZS Aksiyalar: −20 000 UZS/);
  assert.match(receipt, /56 000 UZS/);
  await screenshot('04-chekda-aksiya-qatorlari.png', { height: 1250 });
  await closeDialogs();
  console.log('PASS the sale carries the promotions the till showed and the receipt lists them');

  // 4. A promotion changes while the cart waits: the server refuses with 409 and the till
  // shows the new figures; the second attempt goes through with the new promotions.
  await openPos();
  await product('Asal 0.5 kg');
  await cartCount(1);
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '20 000 UZS'`);
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] form button[type="submit"]'))`);
  // The shop's owner lowers the percent while the cashier is at the checkout window.
  await browser.evaluate(`promotionsQA.change(6, { percent: '10.00' })`);
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`promotionsQA.requests.some(row => row.method === 'POST' && row.path === '/api/v1/sales/' && JSON.stringify(row.body.promotions).includes('"20"'))`);
  await wait(`document.body.textContent.includes('Aksiyalar o‘zgardi')`);
  assert.equal(await browser.evaluate('promotionsQA.sales.length'), 1, 'Nothing was saved');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="checkout-promotion"]')?.textContent`)} === 'Aksiyalar:−2 500 UZS'`);
  assert.equal(await text('dialog[open] [data-testid="checkout-total"]'), '22 500 UZS');
  await screenshot('05-aksiya-ozgardi.png');
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`promotionsQA.sales.length === 2`);
  assert.deepEqual((await posted()).at(-1).promotions, [
    { promotion: 6, name: 'Asal haftaligi', kind: 'percent', variant: 62, off: '2500.00', free_quantity: null, percent: '10' },
  ]);
  assert.equal((await browser.evaluate('promotionsQA.sales')).at(-1).total_amount, '22500.00');
  await closeDialogs();
  console.log('PASS a promotion that changed meanwhile is refused with 409 and confirmed anew');

  // 5. The public receipt, the shift and its Z-report.
  const token = (await browser.evaluate('promotionsQA.sales'))[0].public_token;
  await browser.call('Page.navigate', { url: `${base}/r/${token}` });
  await wait(`Boolean(document.querySelector('[data-testid="public-receipt-promotion"]'))`);
  assert.equal(await text('[data-testid="public-receipt-promotion"]'), 'Aksiyalar −20 000 UZS');
  const publicPage = await text('main, body');
  assert.match(publicPage, /2 \+ 1 Olma \(1 dona sovg‘a\)/);
  assert.match(publicPage, /Asal haftaligi \(−20%\)/);
  assert.match(publicPage, /Siz tejadingiz 24 000 UZS/);
  await screenshot('06-elektron-chekda-aksiya.png', { width: 430, height: 1150 });
  console.log('PASS the public receipt lists the promotions and what the customer saved');

  await browser.call('Page.navigate', { url: `${base}/shifts` });
  await wait(`Boolean(document.querySelector('[data-testid="shift-promotion"]'))`);
  assert.equal(await text('[data-testid="shift-promotion"]'), 'Aksiyalar 22 500 UZS');
  await click('button', 'Batafsil Z-Chek');
  await wait(`Boolean(document.querySelector('[data-testid="z-report-promotion"]'))`);
  assert.equal(await text('[data-testid="z-report-promotion"]'), 'Aksiyalar (savdodan ayrilgan): 22 500 UZS');
  await screenshot('07-z-hisobotda-aksiya.png', { height: 1200 });
  await closeDialogs();
  console.log('PASS the open shift and the Z-report show what promotions took off');

  // 6. The "Aksiyalar" page: the list with its results, a new promotion, stopping and deleting.
  await browser.call('Page.navigate', { url: `${base}/sales/promotions` });
  await wait(`Boolean(document.querySelector('[data-testid="promotion-5"]'))`);
  assert.match(await text('[data-testid="promotion-5"]'), /2 \+ 1 Olma 2 \+ 1: «Olma 1 kg» — har 3 donadan 1 donasi sovg‘a Amalda/);
  assert.equal(await text('[data-testid="promotion-results-5"]'), '1 ta chek · −10 000 so‘m · 1 dona sovg‘a');
  assert.equal(await text('[data-testid="promotion-results-6"]'), '2 ta chek · −12 500 so‘m');
  await screenshot('08-aksiyalar-sahifasi.png');

  await click('button', 'Yangi aksiya');
  await wait(`Boolean(document.querySelector('[data-testid="promotion-form"]'))`);
  await type('Aksiya nomi', 'Choy kuni');
  await click('[role="radiogroup"][aria-label="Aksiya turi"] button', 'Foizli chegirma');
  await wait(`Boolean(document.querySelector('input[aria-label="Chegirma foizi"]'))`);
  await type('Chegirma foizi', '12,5');
  await type('Eng kam chek summasi', '50000');
  await click('[role="radiogroup"][aria-label="Qaysi tovarlarga"] button', 'Kategoriya');
  await wait(`${live('[role="button"][aria-haspopup="listbox"]')}.length > 0`);
  await browser.evaluate(`${live('[role="button"][aria-haspopup="listbox"]')}.at(-1).click()`);
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes('Ichimliklar'))`);
  await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes('Ichimliklar')).click()`);
  await wait(`${plain(`document.querySelector('[data-testid="promotion-preview"]')?.textContent`)}.includes('«Ichimliklar» kategoriyasiga')`);
  assert.equal(await text('[data-testid="promotion-preview"]'), '12.5% chegirma «Ichimliklar» kategoriyasiga, chek 50 000 so‘mdan oshsa');
  await screenshot('09-yangi-aksiya-oynasi.png');
  await browser.evaluate(`document.querySelector('[data-testid="promotion-form"] button[type="submit"]').click()`);
  await wait(`promotionsQA.rows.length === 3`);
  const created = await browser.evaluate(`promotionsQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/promotions/').map(row => row.body)`);
  assert.deepEqual(created, [{
    name: 'Choy kuni', kind: 'percent', is_active: true, starts_on: null, ends_on: null,
    percent: '12.50', scope: 'category', category: 2, variants: [], min_total: '50000.00',
  }]);
  await wait(`[...document.querySelectorAll('[data-testid^="promotion-"]')].some(node => node.textContent.includes('Choy kuni'))`);
  console.log('PASS a new percent promotion is created from the page with the server\'s own rules');

  // It runs now, so the till applies it to the tea: 15 000 − 12.5% of a 50 000 receipt.
  const newId = await browser.evaluate(`promotionsQA.rows.at(-1).id`);
  await click(`[data-testid="promotion-${newId}"] button`, 'To‘xtatish');
  await wait(`promotionsQA.rows.at(-1).is_active === false`);
  await wait(`${live(`[data-testid="promotion-${newId}"] button`)}.some(node => node.textContent.trim() === 'Yoqish')`);
  assert.match(await text(`[data-testid="promotion-${newId}"]`), /To‘xtatilgan/);
  await click(`[data-testid="promotion-${newId}"] button`, 'O‘chirish');
  await wait(`document.body.textContent.includes('butunlay o‘chiriladi')`);
  await click('button', 'Ha, o‘chirish');
  await wait(`promotionsQA.rows.length === 2`);
  await wait(`!document.querySelector('[data-testid="promotion-${newId}"]')`);
  // A promotion receipts already used is stopped, not deleted: no delete button on it.
  assert.equal(await browser.evaluate(`${live('[data-testid="promotion-5"] button')}.some(node => node.textContent.trim() === 'O‘chirish')`), false);
  console.log('PASS a promotion is stopped, an unused one is deleted, a used one only stopped');

  // 7. A cashier without the permission: no page, but the till still applies the promotions.
  await setRole('cashier');
  await browser.call('Page.navigate', { url: `${base}/sales/promotions` });
  await wait(`document.body.textContent.includes('“Aksiyalarni boshqarish” ruxsati kerak')`);
  assert.equal(await exists('[data-testid="promotions-page"]'), false);
  assert.equal(await browser.evaluate(`promotionsQA.requests.some(row => row.path === '/api/v1/sales/promotions/' && row.method === 'GET' && promotionsQA.role === 'cashier')`), false, 'The page asks nothing without the permission');
  await openPos();
  await product('Olma 1 kg');
  await product('Olma 1 kg');
  await product('Olma 1 kg');
  await cartCount(3);
  await wait(`Boolean(document.querySelector('[data-testid="line-promotion-61"]'))`);
  assert.equal(await total(), '20 000 UZS');
  await screenshot('10-kassirda-aksiya-ishlaydi.png');
  console.log('PASS a cashier without the permission sees no page, and the till still gives the gift');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('promotions: gift hints, percent off, discount from the promotion price, the claim, a 409, receipts, the public page, the shift, the Z-report and the management page work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
