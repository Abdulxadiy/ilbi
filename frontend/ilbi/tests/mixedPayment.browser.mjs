// A receipt paid partly in cash, by card and on credit (F-04) in a real browser against the
// synthetic till API: the owner splits an 80 000 UZS cart, the till says what is still to be
// shared out and what is too much, "the rest" fills a part, a credit part asks for a customer,
// the request carries the parts, and the printed receipt and the sales list name each part.
// Set MIXED_SHOTS to a folder to save screenshots.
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
const shots = process.env.MIXED_SHOTS;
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
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)}) || node.getAttribute('aria-label') === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const type = async (label, value) => {
    await browser.evaluate(`(() => {
      const input = ${live('input')}.find(node => node.getAttribute('aria-label') === ${js(label)});
      if (!input) throw Error('Missing field ' + ${js(label)});
      input.focus(); input.select();
    })()`);
    await browser.call('Input.insertText', { text: value });
  };
  const screenshot = async (name, { height = 900 } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    if (height !== 900) { await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height, deviceScaleFactor: 1, mobile: false }); await delay(250); }
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const left = () => text('dialog[open] [data-testid="mixed-payment-left"]');
  const posted = () => browser.evaluate(`discountQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);

  await browser.call('Page.navigate', { url: `${base}/login` });
  await wait(`document.readyState === 'complete'`);
  await browser.evaluate(`(() => {
    Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key));
    sessionStorage.setItem('discountQA.role', 'owner');
  })()`);
  await browser.call('Page.navigate', { url: `${base}/pos` });
  await wait(`document.querySelectorAll('.glass-card.interactive').length === 2`);
  const product = name => browser.evaluate(`[...document.querySelectorAll('.glass-card.interactive')].find(node => node.textContent.includes(${js(name)})).click()`);
  for (let i = 0; i < 3; i++) await product('Olma 1 kg');
  await product('Asal 0.5 kg');
  await product('Asal 0.5 kg');
  await wait(`${plain(`document.querySelector('[data-testid="cart-total"]')?.textContent`)} === '80 000 UZS'`);

  // 1. "Aralash": the till shares the total out and says what is missing or too much.
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="payment-mixed"]'))`);
  await click('dialog[open] [data-testid="payment-mixed"]', 'Aralash');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="mixed-payment"]'))`);
  assert.equal(await browser.evaluate(`document.querySelector('dialog[open] [data-testid="payment-mixed"]').getAttribute('aria-pressed')`), 'true');
  assert.match(await left(), /Taqsimlandi: 0 \/ 80 000 UZS Naqd, karta, nasiya yoki bonus summasini kiriting\./);
  await type('Karta qismi', '30000');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.innerText`)}.includes('Yana 50000')`);
  await click('dialog[open] button', 'Qolganini naqdga');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.innerText`)}.includes('Tayyor')`);
  assert.equal(await browser.evaluate(`document.querySelector('input[aria-label="Naqd qismi"]').value.replace(/[\\s\\u00a0]/g, '')`), '50000');
  await type('Nasiya qismi', '20000');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.innerText`)}.includes('Qismlar chekdan 20000 so‘m ko‘p.')`);
  await click('dialog[open] button', 'Qolganini naqdga');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.innerText`)}.includes('Tayyor')`);
  console.log('PASS the till shares 80 000 UZS out: what is missing, what is too much, and the rest into cash');

  // 2. A credit part needs a customer; nothing is sent without one.
  assert.ok(await browser.evaluate(`document.querySelector('#pos-counterparty-label')?.textContent.includes('Nasiya qarzdor mijoz')`));
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await delay(300);
  assert.equal((await posted()).length, 0, 'No sale without the customer who owes the credit part');
  await browser.evaluate(`[...document.querySelectorAll('dialog[open] [role="button"][aria-haspopup="listbox"]')].find(node => node.textContent.includes('Mijozni tanlang')).click()`);
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes('Aziz aka'))`);
  await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes('Aziz aka')).click()`);
  await wait(`document.querySelector('dialog[open]')?.textContent.includes('O‘zgartirish')`);
  await screenshot('01-aralash-tolov-oynasi.png', { height: 1100 });
  console.log('PASS a credit part asks for the customer first');

  // 3. The request carries the parts; the receipt prints each one.
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`discountQA.sales.length === 1`);
  const [sent] = await posted();
  assert.equal(sent.payment_type, 'mixed');
  assert.deepEqual(sent.payments, { cash: '30000', card: '30000', debt: '20000' });
  assert.equal(sent.counterparty_id, 11);
  assert.ok('debt_due_date' in sent, 'A credit part may carry its due date');
  await wait(`Boolean(document.querySelector('#printable-pos-receipt [data-testid="receipt-part-debt"]'))`);
  const receipt = await text('#printable-pos-receipt');
  assert.match(receipt, /To‘lov: ARALASH Naqd: 30 000 UZS Karta: 30 000 UZS Nasiya: 20 000 UZS/);
  const nextParts = await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:checkout_mixed_parts') || 'null')`);
  assert.equal(nextParts?.cash || '', '', 'The next receipt starts without parts');
  assert.equal(await browser.evaluate(`localStorage.getItem('ilbi_account_draft:41:7:checkout_method')`), js('CASH'), 'The next receipt starts with cash');
  await screenshot('02-chekda-qismlar.png', { height: 1200 });
  console.log('PASS the request carries the parts and the printed receipt names each one');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('mixed payment: split, checks, customer, request and receipt work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
