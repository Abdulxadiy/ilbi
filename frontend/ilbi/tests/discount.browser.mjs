// Till discounts (F-03) in a real browser against a synthetic API: the owner takes 10% off one
// line and 7 700 UZS off the receipt; the till, the checkout and the printed receipt show the
// same figures the server keeps, and the request carries both discounts; the cart keeps them
// across a reload; a senior cashier is held to the shop's limit, a line's own discount and its
// share of the receipt discount counted together; a cashier without the permission is offered
// no discount at all; the sale's receipt, A4 invoice and public page list the discounts, a void
// gives back the discounted price, and the shift and its Z-report show what came off; the owner
// changes the limit in the settings. Set DISCOUNT_SHOTS to a folder to save screenshots.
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
const shots = process.env.DISCOUNT_SHOTS;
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
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.discountQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  // What the element shows, a space between its parts, as a person reads it.
  const text = selector => browser.evaluate(`${plain(`document.querySelector(${js(selector)})?.innerText`)}.replace(/\\s+/g, ' ').trim()`);
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)}) || node.getAttribute('aria-label') === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const exists = selector => browser.evaluate(`${live(selector)}.length > 0`);
  // Types into the field with this aria-label, replacing what it held.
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
      sessionStorage.setItem('discountQA.role', ${js(role)});
    })()`);
  };
  const openPos = async () => {
    await browser.call('Page.navigate', { url: `${base}/pos` });
    await wait(`document.querySelectorAll('.glass-card.interactive').length === 2`);
  };
  const product = name => browser.evaluate(`(() => {
    const card = [...document.querySelectorAll('.glass-card.interactive')].find(node => node.textContent.includes(${js(name)}));
    if (!card) throw Error('Missing product ' + ${js(name)});
    card.click();
  })()`);
  const cartCount = count => wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').reduce((sum, item) => sum + Number(item.quantity), 0) === ${count}`);
  const total = () => text('[data-testid="cart-total"]');
  const checkoutButton = () => browser.evaluate(`${live('button')}.find(node => node.textContent.includes('To‘lovga O‘tish'))?.disabled`);
  const posted = () => browser.evaluate(`discountQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);
  const closeDialogs = async () => {
    for (let i = 0; i < 3 && await exists('dialog[open]'); i++) {
      await browser.evaluate(`[...document.querySelectorAll('dialog[open]')].at(-1).dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
      await delay(120);
    }
  };

  // 1. The owner: 10% off the apples, 7 700 UZS off the receipt.
  await setRole('owner');
  await openPos();
  for (let i = 0; i < 3; i++) await product('Olma 1 kg');
  await product('Asal 0.5 kg');
  await product('Asal 0.5 kg');
  await cartCount(5);
  assert.equal(await total(), '80 000 UZS');
  assert.equal(await exists('[aria-label="Chek: chegirma berish"]'), true);
  await click('button', 'Olma 1 kg: chegirma berish');
  await wait(`Boolean(document.querySelector('input[aria-label="Olma 1 kg: chegirma qiymati"]'))`);
  await type('Olma 1 kg: chegirma qiymati', '10');
  await wait(`${plain(`document.querySelector('[data-testid="line-total-61"]')?.textContent`)} === '27 000 UZS'`);
  assert.equal(await total(), '77 000 UZS');
  await click('button', 'Chek: chegirma berish');
  await wait(`Boolean(document.querySelector('input[aria-label="Chek: chegirma qiymati"]'))`);
  await click('[role="radiogroup"][aria-label="Chek: chegirma turi"] button', 'Chegirma summa bilan');
  await type('Chek: chegirma qiymati', '7700');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '69 300 UZS'`);
  assert.match(await text('[data-testid="cart-discount-summary"]'), /Chegirmasiz: 80 000 UZS Chegirma: −10 700 UZS/);
  assert.equal(await browser.evaluate(`localStorage.getItem('ilbi_account_draft:41:7:pos_receipt_discount')`), js({ kind: 'amount', value: '7700' }));
  await screenshot('01-kassa-qator-va-chek-chegirmasi.png');
  console.log('PASS the owner gives a line and a receipt discount and the till shows 69 300 UZS');

  // The cart keeps both discounts across a reload.
  await openPos();
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '69 300 UZS'`);
  assert.equal(await browser.evaluate(`document.querySelector('input[aria-label="Olma 1 kg: chegirma qiymati"]')?.value`), '10');
  console.log('PASS the discounts stay with the cart after a reload');

  // The checkout repeats the figures; the request carries both discounts.
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="checkout-discount"]'))`);
  assert.match(await text('dialog[open] [data-testid="checkout-discount"]'), /Chegirmasiz: 80 000 UZS Tovar chegirmalari: −3 000 UZS Chek chegirmasi: −7 700 UZS/);
  assert.equal(await text('dialog[open] [data-testid="checkout-total"]'), '69 300 UZS');
  // A buyer on the sale, so it also gets an A4 invoice.
  await browser.evaluate(`[...document.querySelectorAll('dialog[open] [role="button"][aria-haspopup="listbox"]')].find(node => node.textContent.includes('Oddiy chakana xaridor')).click()`);
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes('Aziz aka'))`);
  await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes('Aziz aka')).click()`);
  await wait(`document.querySelector('dialog[open]')?.textContent.includes('O‘zgartirish')`);
  await screenshot('02-tolov-oynasida-chegirma.png');
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`discountQA.sales.length === 1`);
  const [sent] = await posted();
  assert.deepEqual(sent.items, [
    { product_variant_id: 61, quantity: 3, unit_price: 10000, discount: { kind: 'percent', value: '10' } },
    { product_variant_id: 62, quantity: 2, unit_price: 25000 },
  ]);
  assert.deepEqual(sent.discount, { kind: 'amount', value: '7700' });
  assert.equal(sent.counterparty_id, 11);
  const [sale] = await browser.evaluate('discountQA.sales');
  assert.equal(sale.total_amount, '69300.00', 'The server charged what the till showed');
  assert.deepEqual(sale.items.map(item => [item.total_price, item.discount.amount]), [['24300.00', '5700.00'], ['45000.00', '5000.00']]);
  await wait(`Boolean(document.querySelector('#printable-pos-receipt'))`);
  const receipt = await text('#printable-pos-receipt');
  assert.match(receipt, /Olma 1 kg.*30 000 UZS.*Chegirma 10%: −3 000 UZS/);
  assert.match(receipt, /Chegirmasiz: 80 000 UZS Tovar chegirmalari: −3 000 UZS Chek chegirmasi: −7 700 UZS/);
  assert.match(receipt, /69 300 UZS/);
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_receipt_discount') || 'null')`), null, 'The next cart starts without the receipt discount');
  await screenshot('03-chek-chegirma-qatorlari.png', { height: 1200 });
  await closeDialogs();
  console.log('PASS the checkout, the request and the printed receipt carry the same discounts');

  // 2. A senior cashier: the shop's 10% limit counts a line's own discount and its receipt share together.
  await setRole('senior');
  await openPos();
  await product('Olma 1 kg');
  await cartCount(1);
  await wait(`document.body.textContent.includes('Sizga ruxsat: har bir tovarga ko‘pi bilan 10% chegirma.')`);
  await click('button', 'Olma 1 kg: chegirma berish');
  await wait(`Boolean(document.querySelector('input[aria-label="Olma 1 kg: chegirma qiymati"]'))`);
  await type('Olma 1 kg: chegirma qiymati', '15');
  await wait(`${plain(`document.querySelector('[data-discount-editor="line-61"] [role="alert"]')?.textContent`)}.includes('Chegirma chegarasi 10%')`);
  assert.equal(await text('[data-discount-editor="line-61"] [role="alert"]'), 'Chegirma chegarasi 10%: «Olma 1 kg» uchun jami chegirma 15% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.');
  assert.equal(await checkoutButton(), true, 'The checkout stays closed past the limit');
  assert.equal(await total(), '10 000 UZS');
  await screenshot('04-katta-kassir-chegaradan-oshdi.png');
  await type('Olma 1 kg: chegirma qiymati', '5');
  await click('button', 'Chek: chegirma berish');
  await wait(`Boolean(document.querySelector('input[aria-label="Chek: chegirma qiymati"]'))`);
  await type('Chek: chegirma qiymati', '6');
  await wait(`${plain(`document.querySelector('[data-discount-editor="line-61"] [role="alert"]')?.textContent`)}.includes('10.7%')`);
  assert.ok(await browser.evaluate(`document.body.textContent.includes('Chegirmani tuzating: savatdagi qizil xabarni ko‘ring.')`));
  await type('Chek: chegirma qiymati', '5');
  await wait(`!document.querySelector('[data-discount-editor] [role="alert"]')`);
  assert.equal(await total(), '9 025 UZS');
  assert.equal(await checkoutButton(), false);
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] form button[type="submit"]'))`);
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`discountQA.sales.length === 2`);
  assert.deepEqual((await posted()).at(-1).discount, { kind: 'percent', value: '5' });
  assert.equal((await browser.evaluate('discountQA.sales'))[1].total_amount, '9025.00');
  await closeDialogs();
  console.log('PASS a senior cashier is held to the limit, own discount and receipt share together');

  // 3. A cashier without the permission is offered no discount.
  await setRole('cashier');
  await openPos();
  await product('Olma 1 kg');
  await cartCount(1);
  await wait(`discountQA.requests.some(row => row.path === '/api/v1/sales/pos-settings/')`);
  await delay(200);
  assert.equal(await exists('button[aria-label$=": chegirma berish"]'), false);
  assert.equal(await browser.evaluate(`document.body.textContent.includes('Chek chegirmasi')`), false);
  console.log('PASS a cashier without the permission sees no discount buttons');
  // The price itself is free: a lower one is only pointed out, and the sale goes on.
  assert.equal(await exists('[role="note"]'), false);
  await browser.evaluate(`(() => { const input = document.querySelector('[data-api-field="customPrice"]'); input.focus(); input.select(); })()`);
  await browser.call('Input.insertText', { text: '500' });
  await wait(`${plain(`document.querySelector('[role="note"]')?.textContent`)}.includes('Diqqat, narx past: Sotuv narxi 10 000')`);
  await screenshot('10-past-narx-ogohlantirish.png');
  assert.equal(await checkoutButton(), false);
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] form button[type="submit"]:not(:disabled)'))`);
  await closeDialogs();
  console.log('PASS a cashier without the permission may still sell at a lower price, with a note');

  // 4. The saved sale: receipt, a void at the discounted price, the A4 invoice and the public page.
  await setRole('owner');
  await browser.call('Page.navigate', { url: `${base}/sales?workspace_id=801` });
  await wait(`Boolean(document.querySelector('#printable-receipt'))`);
  assert.match(await text('#printable-receipt'), /Chegirma 10%: −3 000 UZS.*Chegirmasiz: 80 000 UZS Tovar chegirmalari: −3 000 UZS Chek chegirmasi: −7 700 UZS/);
  await browser.evaluate(`(() => {
    const row = ${live('div')}.filter(node => node.textContent.includes('Olma 1 kg') && node.textContent.includes('dona qoldi') && node.querySelector('button')).at(-1);
    [...row.querySelectorAll('button')].find(node => node.textContent.trim() === 'Bekor qilish').click();
  })()`);
  await wait(`Boolean(document.querySelector('[data-testid="void-item-refund"]'))`);
  assert.equal(await text('[data-testid="void-item-refund"]'), 'Qaytariladigan pul: 24 300 UZS');
  await browser.evaluate(`(() => {
    const input = document.getElementById('sales-qaytariladigan-miqdor');
    input.focus(); input.select();
  })()`);
  await browser.call('Input.insertText', { text: '1' });
  await wait(`${plain(`document.querySelector('[data-testid="void-item-refund"]')?.textContent`)} === 'Qaytariladigan pul: 8 100 UZS'`);
  assert.match(await browser.evaluate(`[...document.querySelectorAll('dialog[open]')].at(-1).textContent`), /pul chegirmadan keyingi narxda qaytadi/);
  await screenshot('05-qaytarishda-chegirmali-narx.png');
  assert.equal(await browser.evaluate(`discountQA.requests.filter(row => row.path.includes('/void/')).length`), 0, 'Nothing is voided');
  await closeDialogs();
  console.log('PASS the sale shows its discounts and a void gives back the discounted price');

  await browser.call('Page.navigate', { url: `${base}/sales` });
  await wait(`Boolean(document.querySelector('button[aria-label="Faktura"]'))`);
  await wait(`[...document.querySelectorAll('tr')].some(row => row.textContent.includes('#REC-801'))`);
  await browser.evaluate(`[...document.querySelectorAll('tr')].find(row => row.textContent.includes('#REC-801')).querySelector('button[aria-label="Faktura"]').click()`);
  await wait(`Boolean(document.querySelector('#printable-invoice-a4'))`);
  const invoice = await text('#printable-invoice-a4');
  assert.match(invoice, /Olma 1 kg.*Chegirma 10%: −3 000 UZS/);
  assert.match(invoice, /Chegirmasiz qiymati: 80 000 UZS Tovar chegirmalari: −3 000 UZS Chek chegirmasi: −7 700 UZS/);
  assert.match(invoice, /69 300 UZS/);
  await browser.evaluate(`document.querySelector('#printable-invoice-a4').scrollIntoView({ block: 'start' })`);
  await screenshot('06-a4-fakturada-chegirma.png', { height: 1300 });
  await closeDialogs();

  const token = (await browser.evaluate('discountQA.sales'))[0].public_token;
  await browser.call('Page.navigate', { url: `${base}/r/${token}` });
  await wait(`Boolean(document.querySelector('[data-testid="public-receipt-discount"]'))`);
  assert.match(await text('[data-testid="public-receipt-discount"]'), /Chegirmasiz 80 000 UZS Tovar chegirmalari −3 000 UZS Chek chegirmasi −7 700 UZS Siz tejadingiz 10 700 UZS/);
  await screenshot('07-elektron-chekda-tejaldi.png', { width: 430, height: 1100 });
  console.log('PASS the A4 invoice and the public receipt list the discounts');

  // 5. The shift and its Z-report: what discounts took off its sales (10 700 + 975).
  await browser.call('Page.navigate', { url: `${base}/shifts` });
  await wait(`Boolean(document.querySelector('[data-testid="shift-discount"]'))`);
  assert.equal(await text('[data-testid="shift-discount"]'), 'Berilgan Chegirma 11 675 UZS');
  await click('button', 'Batafsil Z-Chek');
  await wait(`Boolean(document.querySelector('[data-testid="z-report-discount"]'))`);
  assert.equal(await text('[data-testid="z-report-discount"]'), 'Chegirma (savdodan ayrilgan): 11 675 UZS');
  await screenshot('08-z-hisobotda-chegirma.png', { height: 1200 });
  await closeDialogs();
  console.log('PASS the open shift and the Z-report show what discounts took off');

  // 6. The owner changes the limit in the settings; the till goes by the new one.
  await browser.call('Page.navigate', { url: `${base}/services` });
  await wait(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Chek va soliqlar'))`);
  await click('button', 'Chek va soliqlar');
  await wait(`Boolean(document.querySelector('[data-testid="discount-limit-settings"] input'))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="discount-limit-settings"] input').value`), '10');
  const saveDisabled = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="discount-limit-settings"] button')].find(node => node.textContent.includes('Chegarani saqlash')).disabled`);
  assert.equal(await saveDisabled(), true, 'Nothing to save yet');
  await browser.evaluate(`(() => { const input = document.querySelector('[data-testid="discount-limit-settings"] input'); input.focus(); input.select(); })()`);
  await browser.call('Input.insertText', { text: '150' });
  await wait(`${plain(`document.querySelector('[data-testid="discount-limit-settings"] [role="alert"]')?.textContent`)}.includes('0 dan 100 gacha')`);
  assert.equal(await saveDisabled(), true, 'A wrong limit is not saved');
  await browser.evaluate(`(() => { const input = document.querySelector('[data-testid="discount-limit-settings"] input'); input.focus(); input.select(); })()`);
  await browser.call('Input.insertText', { text: '12,5' });
  await wait(`!document.querySelector('[data-testid="discount-limit-settings"] [role="alert"]')`);
  await browser.evaluate(`document.querySelector('[data-testid="discount-limit-settings"]').scrollIntoView({ block: 'center' })`);
  await screenshot('09-sozlamada-chegirma-chegarasi.png');
  assert.equal(await saveDisabled(), false);
  await click('[data-testid="discount-limit-settings"] button', 'Chegarani saqlash');
  await wait(`discountQA.limit === '12.50'`);
  const patches = await browser.evaluate(`discountQA.requests.filter(row => row.method === 'PATCH' && row.path === '/api/v1/sales/pos-settings/').map(row => row.body)`);
  assert.deepEqual(patches, [{ max_discount_percent: '12.50' }]);
  await wait(`document.querySelector('[data-testid="discount-limit-settings"] input').value === '12.5'`);

  await setRole('senior');
  await openPos();
  await product('Asal 0.5 kg');
  await cartCount(1);
  await wait(`document.body.textContent.includes('Sizga ruxsat: har bir tovarga ko‘pi bilan 12.5% chegirma.')`);
  console.log('PASS the owner changes the limit and the till goes by it');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('discounts: line and receipt discounts, reload, checkout, receipt, limit, permission, void, invoice, public receipt, Z-report and settings work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
