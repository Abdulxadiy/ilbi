// «Mijozni bazaga saqlaysizmi?» at the till, in a real browser against a synthetic API: the
// question stands under the customer list for any payment and may be left unanswered; the name,
// surname and two optional numbers go with the sale; a number the base has offers its customer;
// a credit sale may go to a customer typed in on the spot; a cashier without the customers page
// saves one too. Set SAVE_CUSTOMER_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDebtLimitFixture } from './browser/debtLimitFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.SAVE_CUSTOMER_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDebtLimitFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  };
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])') && node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const field = name => `[data-api-field="new_customer.${name}"]`;
  const type = async (name, value) => {
    await browser.evaluate(`document.querySelector(${js(field(name))}).focus()`);
    await delay(60);
    await browser.evaluate(`document.querySelector(${js(field(name))}).select()`);
    await browser.call('Input.insertText', { text: value });
  };
  const seen = testid => browser.evaluate(`Boolean(document.querySelector('dialog[open] [data-testid="${testid}"]'))`);
  const sales = () => browser.evaluate(`debtLimitQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);
  const screenshot = async (name, { width = 1440, height = 900 } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(300);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const setRole = async role => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`(() => { localStorage.clear(); sessionStorage.setItem('debtLimitQA.role', ${js(role)}); })()`);
  };
  const checkout = async (payment = 'Naqd Pul') => {
    await browser.evaluate(`Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key))`);
    await browser.call('Page.navigate', { url: `${base}/pos` });
    await wait(`Boolean(document.querySelector('.glass-card.interactive'))`);
    await browser.evaluate(`document.querySelector('.glass-card.interactive').click()`);
    await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[0]?.quantity == 1`);
    await click('button', 'To‘lovga O‘tish');
    await wait(`Boolean(document.querySelector('dialog[open] [data-testid="save-customer-ask"]'))`);
    await click('dialog[open] button', payment);
  };
  const startSaving = async () => {
    await click('dialog[open] button', 'Ha, saqlash');
    await wait(`Boolean(document.querySelector('dialog[open] [data-testid="save-customer"]'))`);
  };
  const pay = () => browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  const sold = () => wait(`debtLimitQA.sales.length === 1 && document.body.textContent.includes('Sotuv muvaffaqiyatli amalga oshirildi')`);

  // Left unanswered, the question changes nothing.
  await setRole('owner');
  await checkout();
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="save-customer-ask"]').textContent`), /Mijozni bazaga saqlaysizmi\?/);
  await screenshot('01-savol.png');
  await pay();
  await sold();
  assert.equal('new_customer' in (await sales())[0], false);
  assert.equal((await sales())[0].counterparty_id, null);
  console.log('PASS the question may be left unanswered');

  // A cash sale saves the customer with both numbers.
  await checkout();
  await startSaving();
  await pay();
  await delay(200);
  assert.equal((await sales()).length, 0, 'Without a name nothing is sent');
  await type('first_name', 'Sardor');
  await type('last_name', 'Karimov');
  await type('phone_number', '901234567');
  await type('phone_number_2', '935556677');
  await screenshot('02-mijoz-malumotlari.png');
  await screenshot('03-telefonda.png', { width: 390, height: 844 });
  await pay();
  await sold();
  const [cash] = await sales();
  assert.deepEqual(cash.new_customer, { first_name: 'Sardor', last_name: 'Karimov', phone_number: '+998901234567', phone_number_2: '+998935556677' });
  assert.equal(cash.payment_type, 'cash');
  assert.equal(cash.counterparty_id, null);
  await wait(`document.body.textContent.includes('Mijoz bazaga saqlandi: Sardor Karimov')`);
  assert.equal(await browser.evaluate(`localStorage.getItem('ilbi_account_draft:41:7:checkout_new_customer')`), 'null', 'The next sale starts empty');
  console.log('PASS a cash sale saves the name, the surname and both numbers');

  // «Saqlamaslik» forgets what was typed.
  await checkout();
  await startSaving();
  await type('first_name', 'Xato');
  await click('dialog[open] button', 'Saqlamaslik');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="save-customer-ask"]'))`);
  await pay();
  await sold();
  assert.equal('new_customer' in (await sales())[0], false);

  // A number the base has: the till names the customer and offers them.
  await checkout();
  await startSaving();
  await type('first_name', 'Bek');
  await type('phone_number', '902223344');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="save-customer-known"]'))`);
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="save-customer-known"]').textContent`), /Bu raqam bazada bor: Bekzod \(\+998902223344\)\. Chek shu mijoz nomiga yoziladi\./);
  await screenshot('04-raqam-bazada-bor.png');
  await pay();
  await sold();
  await wait(`document.body.textContent.includes('Chek bazadagi mijoz nomiga yozildi: Bekzod')`);
  await checkout('Nasiya / Qarz');
  await startSaving();
  await type('phone_number', '902223344');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="save-customer-known"]'))`);
  await click('dialog[open] button', 'Shu mijozni tanlash');
  await wait(`document.querySelector('dialog[open]').textContent.includes('O‘zgartirish')`);
  assert.equal(await seen('save-customer'), false);
  await pay();
  await sold();
  const chosen = (await sales())[0];
  assert.equal(chosen.counterparty_id, 12);
  assert.equal('new_customer' in chosen, false);
  console.log('PASS a number the base already has offers its customer');

  // A cashier who cannot open the customers page saves one on a credit sale, by name alone.
  await setRole('cashier');
  await checkout('Nasiya / Qarz');
  await startSaving();
  assert.equal(await browser.evaluate(`document.querySelector('dialog[open]').textContent.includes('Majburiy')`), false);
  await type('first_name', 'Nodira');
  await screenshot('05-nasiyaga-yangi-mijoz.png');
  await pay();
  await sold();
  const [credit] = await sales();
  assert.deepEqual(credit.new_customer, { first_name: 'Nodira' });
  assert.equal(credit.payment_type, 'debt');
  console.log('PASS a cashier saves a new customer on a credit sale');
  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('save customer: the question, the fields, a known number, credit and the cashier work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
