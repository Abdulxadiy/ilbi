// Product card and label scales (F-28, F-14, F-07) in a real browser against a synthetic API:
// the owner gives the cheese a scale PLU and the tea a second barcode, a pack and a transfer
// price from the catalog's "Karta" button; a barcode another product owns is refused; the shop's
// scale prefix is set in the settings and the PLU list shows the cheese; at the till a scale's
// barcode puts 1.25 kg of cheese in the cart, the tea's second barcode finds the tea, and
// "O‘tkazma narxi" switches the tea to its transfer price and back. Set CARD_SHOTS to a folder
// to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDiscountFixture } from './browser/discountFixture.js';
import { installProductCardFixture } from './browser/productCardFixture.js';
import { scaleBarcode } from '../src/utils/variantCard.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.CARD_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDiscountFixture.toString()})()` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installProductCardFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.cardQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)}) || node.getAttribute('aria-label') === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const fill = async (selector, value) => {
    await browser.evaluate(`(() => { const node = ${live(selector)}.at(-1); if (!node) throw Error('Missing ' + ${js(selector)}); node.focus(); node.select?.(); })()`);
    await browser.call('Input.insertText', { text: value });
  };
  const screenshot = async name => {
    if (!shots) return;
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
  };
  const field = label => `[data-testid="variant-card-modal"] input[placeholder="${label}"]`;

  await browser.call('Page.navigate', { url: `${base}/login` });
  await wait(`document.readyState === 'complete'`);
  await browser.evaluate(`(() => { sessionStorage.clear(); Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:')).forEach(key => localStorage.removeItem(key)); })()`);

  // 1. The cheese is weighed: the card takes a PLU only for goods sold in kilograms.
  await browser.call('Page.navigate', { url: `${base}/catalog` });
  await wait(`Boolean(document.querySelector('[data-testid="variant-card-71"]'))`);
  await browser.evaluate(`document.querySelector('[data-testid="variant-card-71"]').click()`);
  await wait(`Boolean(document.querySelector('[data-testid="variant-card-weighted"]'))`);
  await browser.evaluate(`document.querySelector('[data-testid="variant-card-weighted"]').click()`);
  await wait(`Boolean(document.querySelector('[data-testid="variant-card-problems"]'))`, 100);
  await fill('[data-testid="variant-card-plu"]', '123');
  await wait(`!document.querySelector('[data-testid="variant-card-problems"]')`);
  await screenshot('01-tarozi-plu.png');
  await click('[data-testid="variant-card-modal"] button', 'Saqlash');
  await wait(`cardQA.cards[71]?.plu === 123 && cardQA.cards[71].is_weighted`);
  await wait(`!document.querySelector('dialog[open] [data-testid="variant-card-modal"]')`);
  console.log('PASS the cheese gets a scale PLU from its card');

  // 2. The tea: a barcode another product owns is refused; then a second barcode, a pack and a transfer price.
  await wait(`Boolean(document.querySelector('[data-testid="variant-card-72"]'))`);
  await browser.evaluate(`document.querySelector('[data-testid="variant-card-72"]').click()`);
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="variant-card-barcodes"]'))`);
  const weighable = await browser.evaluate(`document.querySelector('dialog[open] [data-testid="variant-card-weighted"]').disabled`);
  assert.equal(weighable, true, 'A piece product cannot be weighed');
  await fill('dialog[open] [data-testid="variant-card-barcodes"]', '00071');
  await click('[data-testid="variant-card-modal"] button', 'Saqlash');
  await wait(`document.body.textContent.includes('allaqachon «Pishloq» tovarida bor')`);
  assert.equal(await browser.evaluate(`cardQA.cards[72] ?? null`), null);
  await fill('dialog[open] [data-testid="variant-card-barcodes"]', 'CHOY-ESKI\nCHOY-ESKI');
  await fill(field('masalan: quti'), 'quti');
  await wait(`Boolean(document.querySelector('[data-testid="variant-card-problems"]'))`);
  await fill(field('masalan: 12'), '12');
  await fill(field('Bo‘sh: oddiy narx'), '11000');
  await wait(`!document.querySelector('[data-testid="variant-card-problems"]')`);
  await screenshot('02-tovar-kartasi.png');
  await click('[data-testid="variant-card-modal"] button', 'Saqlash');
  await wait(`cardQA.cards[72]?.price_transfer === '11000.00'`);
  const tea = await browser.evaluate(`cardQA.cards[72]`);
  assert.deepEqual(tea.extra_barcodes, ['CHOY-ESKI']);
  assert.equal(tea.pack_name, 'quti');
  assert.equal(tea.pack_size, '12.000');
  console.log('PASS a taken barcode is refused; the tea gets a second barcode, a pack and a transfer price');

  // 3. The scale prefix in the settings; the PLU list shows the cheese.
  await browser.call('Page.navigate', { url: `${base}/services` });
  await wait(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Chek va soliqlar'))`);
  await click('button', 'Chek va soliqlar');
  await wait(`Boolean(document.querySelector('[data-testid="scale-settings"] input'))`);
  await fill('[data-testid="scale-settings"] input', '2');
  await wait(`Boolean(document.querySelector('[data-testid="scale-settings"] [role="alert"]'))`);
  await fill('[data-testid="scale-settings"] input', '20, 21');
  await wait(`!document.querySelector('[data-testid="scale-settings"] [role="alert"]')`);
  const sample = scaleBarcode('20', 5, 123, 1250);
  await wait(`document.querySelector('[data-testid="scale-sample"]')?.textContent === ${js(sample)}`);
  await click('[data-testid="scale-settings"] button', 'Saqlash');
  await wait(`cardQA.scale.prefixes.join(',') === '20,21'`);
  await wait(`${plain(`document.querySelector('[data-testid="scale-items"]')?.innerText`)}.includes('123')`);
  await browser.evaluate(`document.querySelector('[data-testid="scale-settings"]').scrollIntoView({ block: 'center' })`);
  await screenshot('03-tarozi-sozlamasi.png');
  console.log('PASS the scale prefixes are saved and the PLU list shows the cheese');

  // 4. The till: a scale code brings the weight, a second barcode finds the tea, the transfer price applies.
  await browser.call('Page.navigate', { url: `${base}/pos` });
  const search = 'input[placeholder^="Shtrix-kod"]';
  await wait(`Boolean(document.querySelector(${js(search)}))`);
  const scan = async code => {
    await fill(search, code);
    await browser.evaluate(`document.querySelector(${js(search)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  };
  const cart = () => browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').map(item => [item.variant.id, Number(item.quantity), Number(item.customPrice)])`);
  await scan(scaleBarcode('20', 5, 123, 1250));
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 1`);
  assert.deepEqual(await cart(), [[71, 1.25, 80000]]);
  await wait(`${plain(`document.querySelector('[data-testid="line-total-71"]')?.textContent`)} === '100 000 UZS'`);
  await scan('CHOY-ESKI');
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length === 2`);
  assert.deepEqual(await cart(), [[71, 1.25, 80000], [72, 1, 12000]]);
  // Another scale code for the same cheese adds its weight to the line.
  await scan(scaleBarcode('21', 5, 123, 500));
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[0]?.quantity === 1.75`);
  await browser.evaluate(`document.querySelector('[data-testid="pos-transfer-price"]').click()`);
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[1]?.customPrice === 11000`);
  assert.deepEqual(await cart(), [[71, 1.75, 80000], [72, 1, 11000]], 'Only the product with a transfer price changes');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="pos-transfer-price"]').getAttribute('aria-pressed')`), 'true');
  await screenshot('04-kassada-tarozi-va-otkazma.png');
  await browser.evaluate(`document.querySelector('[data-testid="pos-transfer-price"]').click()`);
  await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[1]?.customPrice === 12000`);
  console.log('PASS the till weighs by the scale code, finds the second barcode and switches to the transfer price');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('product card: PLU, second barcode, pack, transfer price, scale settings and the till work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
