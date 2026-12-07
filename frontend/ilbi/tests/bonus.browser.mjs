// Customer bonus points (F-10) in a real browser against a synthetic API. The till shows the
// card the server sends, fills the bonus part of a split payment with it, keeps the cashier
// inside the shop's share, and the receipt, the public page, the shift and its Z-report all say
// what the points did. The "Bonuslar" page sets the tiers and the share, reads the customers'
// report and corrects a balance by hand; a cashier sees no page but still pays with points, and
// a user without the permission sees nothing at all. Set BONUS_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installBonusFixture } from './browser/bonusFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.BONUS_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installBonusFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.bonusQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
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
      sessionStorage.setItem('bonusQA.role', ${js(role)});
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
  const posted = () => browser.evaluate(`bonusQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);
  const closeDialogs = async () => {
    for (let i = 0; i < 3 && await exists('dialog[open]'); i++) {
      await browser.evaluate(`[...document.querySelectorAll('dialog[open]')].at(-1).dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
      await delay(120);
    }
  };
  const chooseCustomer = async name => {
    const picker = `document.querySelector('dialog[open] [role="button"][aria-haspopup="listbox"][aria-labelledby^="pos-counterparty-label"]')`;
    await wait(`Boolean(${picker})`);
    await browser.evaluate(`${picker}.click()`);
    await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes(${js(name)}))`);
    await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes(${js(name)})).click()`);
    await wait(`document.querySelector('dialog[open]')?.textContent.includes('O\u2018zgartirish')`);
  };

  // 1. No customer yet: the till says whose points it would be, and nothing more.
  await setRole('owner');
  await openPos();
  await product('Asal 0.5 kg');
  await cartCount(1);
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="bonus-panel"]'))`);
  assert.equal(await text('dialog[open] [data-testid="bonus-panel"]'), 'Bonus ball uchun mijozni tanlang.');
  await screenshot('01-kassa-mijoz-tanlanmagan.png');
  console.log('PASS with no customer the till only says whose points these would be');

  // 2. The customer's card: the balance, the share of this receipt it may cover, what it earns.
  await chooseCustomer('Aziz aka');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="bonus-balance"]')?.textContent`)} === 'Qoldiq: 12 500 so‘m'`);
  // 30% of a 25 000 receipt is 7 500, less than the 12 500 the card holds.
  assert.equal(await text('dialog[open] [data-testid="bonus-use"]'), 'Ballarni ishlatish (7 500 so‘m)');
  assert.equal(await text('dialog[open] [data-testid="bonus-earns"]'),
    'Bu chekdan 250 so‘m ball yig‘iladi (1%, «Oddiy mijoz»).');
  await screenshot('02-kassa-bonus-kartasi.png');
  console.log('PASS the till shows the balance, the share of the receipt and the 1% tier');

  // 3. Spending the points turns the receipt into parts; the rest goes in cash.
  await click('dialog[open] button', 'Ballarni ishlatish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="mixed-payment"]'))`);
  assert.equal(await text('dialog[open] [data-testid="bonus-used"]'), 'Bu chekda ishlatiladi: 7 500 so‘m');
  // The part paid with points earns nothing: 1% of the 17 500 left.
  assert.equal(await text('dialog[open] [data-testid="bonus-earns"]'),
    'Bu chekdan 175 so‘m ball yig‘iladi (1%, «Oddiy mijoz»); ball bilan to‘langan qism ball keltirmaydi.');
  assert.match(await text('dialog[open] [data-testid="mixed-payment-left"]'), /Taqsimlandi: 7 500 \/ 25 000 UZS Yana 17500 so‘m taqsimlanishi kerak/);
  await click('dialog[open] button', 'Qolganini naqdga');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.textContent`)}.includes('Tayyor')`);
  await screenshot('03-kassa-ball-bilan-tolov.png');

  // The cashier cannot send more than the share allows: the till says so and sends nothing.
  await type('Bonus qismi', '10000');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.textContent`)}.includes('Bonus ko‘pi bilan 7500 so‘m ishlatiladi.')`);
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`${plain('document.body.textContent')}.includes('Aralash to‘lov: Bonus ko‘pi bilan 7500 so‘m ishlatiladi.')`);
  assert.equal(await browser.evaluate(`bonusQA.requests.some(row => row.method === 'POST' && row.path === '/api/v1/sales/')`), false,
    'Nothing was sent while the bonus part was over the share');
  await type('Bonus qismi', '7500');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.textContent`)}.includes('Tayyor')`);
  console.log('PASS the points fill a payment part, the rest is cash, and the shop\'s share is kept');

  // 4. The sale: the request carries the bonus part, and the server's answer prints on the receipt.
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`bonusQA.sales.length === 1`);
  assert.deepEqual((await posted()).at(-1).payments, { cash: '17500', bonus: '7500' });
  const [sale] = await browser.evaluate('bonusQA.sales');
  assert.equal(sale.payment_type, 'mixed');
  assert.deepEqual(sale.bonus, {
    version: 1, spent: '7500.00', earned: '175.00', balance_after: '5175.00', rule: 3, rule_name: 'Oddiy mijoz', percent: '1.00',
  });
  await wait(`Boolean(document.querySelector('#printable-pos-receipt'))`);
  const receipt = await text('#printable-pos-receipt');
  assert.match(receipt, /To‘lov: ARALASH/);
  assert.match(receipt, /Naqd: 17 500 UZS/);
  assert.match(receipt, /Bonus: 7 500 UZS/);
  assert.match(receipt, /Bonus yig‘ildi \(1%\): 175 UZS/);
  assert.match(receipt, /Bonus qoldiq: 5 175 UZS/);
  await screenshot('04-chekda-bonus-qatorlari.png', { height: 1250 });
  await closeDialogs();
  console.log('PASS the sale carries the bonus part and the receipt prints what the points did');

  // 5. The server refuses points the card no longer has: the balance fell behind the till's back.
  await openPos();
  await product('Asal 0.5 kg');
  await cartCount(1);
  await click('button', 'To‘lovga O‘tish');
  await chooseCustomer('Aziz aka');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="bonus-use"]')?.textContent`)} === 'Ballarni ishlatish (5 175 so‘m)'`);
  await click('dialog[open] button', 'Ballarni ishlatish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="mixed-payment"]'))`);
  await click('dialog[open] button', 'Qolganini naqdga');
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="mixed-payment-left"]')?.textContent`)}.includes('Tayyor')`);
  // Another till spends most of the balance while this cashier is at the checkout window.
  await browser.evaluate(`bonusQA.spendElsewhere(11, '5000.00')`);
  await browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);
  await wait(`document.body.textContent.includes('bonus balli yetmaydi')`);
  assert.equal(await browser.evaluate('bonusQA.sales.length'), 1, 'Nothing was saved');
  await screenshot('05-ball-yetmadi.png');
  await closeDialogs();
  console.log('PASS a balance that fell meanwhile is refused by the server and nothing is saved');

  // 6. The public receipt, the open shift and its Z-report.
  const token = (await browser.evaluate('bonusQA.sales'))[0].public_token;
  await browser.call('Page.navigate', { url: `${base}/r/${token}` });
  await wait(`Boolean(document.querySelector('[data-testid="public-receipt-bonus"]'))`);
  assert.equal(await text('[data-testid="public-receipt-bonus"]'),
    'Bonus ball bilan to‘landi −7 500 UZS Bonus yig‘ildi (1%) 175 UZS Bonus qoldiq 5 175 UZS');
  await screenshot('06-elektron-chekda-bonus.png', { width: 430, height: 1150 });

  await browser.call('Page.navigate', { url: `${base}/shifts` });
  await wait(`Boolean(document.querySelector('[data-testid="shift-bonus"]'))`);
  assert.equal(await text('[data-testid="shift-bonus"]'), 'Bonus bilan to‘landi 7 500 UZS');
  await click('button', 'Batafsil Z-Chek');
  await wait(`Boolean(document.querySelector('[data-testid="z-report-bonus"]'))`);
  assert.equal(await text('[data-testid="z-report-bonus"]'), 'Bonus bilan to‘landi: 7 500 UZS');
  await screenshot('07-z-hisobotda-bonus.png', { height: 1200 });
  await closeDialogs();
  console.log('PASS the public receipt, the shift and the Z-report all show the points as paid with');

  // 7. The "Bonuslar" page: the tiers, the share, a new tier, stopping and deleting.
  await browser.call('Page.navigate', { url: `${base}/sales/bonus` });
  await wait(`Boolean(document.querySelector('[data-testid="bonus-rule-3"]'))`);
  assert.match(await text('[data-testid="bonus-rule-3"]'), /Oddiy mijoz Har qanday chekka — 1% Amalda/);
  assert.match(await text('[data-testid="bonus-rule-4"]'), /Oltin mijoz 50 000 UZS dan yuqori cheklarga — 3%/);
  assert.equal(await text('[data-testid="bonus-rule-earned-3"]'), '175 so‘m');
  assert.equal(await text('[data-testid="bonus-rule-earned-4"]'), '12 500 so‘m');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="bonus-cap-input"]').value`), '30.00');
  await screenshot('08-bonuslar-sahifasi.png');

  // The share of a receipt the points may cover is the shop's own setting.
  await browser.evaluate(`(() => {
    const input = document.querySelector('[data-testid="bonus-cap-input"]');
    input.focus(); input.select();
  })()`);
  await browser.call('Input.insertText', { text: '50' });
  await wait(`Boolean(document.querySelector('[data-testid="bonus-cap-save"]'))`);
  await browser.evaluate(`document.querySelector('[data-testid="bonus-cap-save"]').click()`);
  await wait(`bonusQA.cap === '50.00'`);
  console.log('PASS the share of a receipt that points may cover is saved from the page');

  await click('button', 'Yangi qoida');
  await wait(`Boolean(document.querySelector('[data-testid="bonus-rule-form"]'))`);
  await type('Qoida nomi', 'Katta xarid');
  await type('Ball foizi', '5,5');
  await type('Eng kam chek summasi', '200000');
  // The form checks the same things the server does, before it asks.
  await type('Eng katta chek summasi', '100000');
  await browser.evaluate(`document.querySelector('[data-testid="bonus-rule-save"]').click()`);
  await wait(`Boolean(document.querySelector('[data-testid="bonus-rule-problem"]'))`);
  assert.equal(await text('[data-testid="bonus-rule-problem"]'), 'Eng katta chek summasi eng kam summadan kichik bo‘lmasin.');
  await screenshot('09-yangi-qoida-oynasi.png');
  await type('Eng katta chek summasi', '');
  await browser.evaluate(`document.querySelector('[data-testid="bonus-rule-save"]').click()`);
  await wait(`bonusQA.rules.length === 3`);
  assert.deepEqual((await browser.evaluate(`bonusQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/bonus/rules/').map(row => row.body)`)), [
    { name: 'Katta xarid', percent: '5.5', min_total: '200000', max_total: null, is_active: true },
  ]);
  const newId = await browser.evaluate(`bonusQA.rules.at(-1).id`);
  await wait(`Boolean(document.querySelector('[data-testid="bonus-rule-${newId}"]'))`);
  assert.match(await text(`[data-testid="bonus-rule-${newId}"]`), /Katta xarid 200 000 UZS dan yuqori cheklarga — 5.5%/);
  console.log('PASS a new tier is checked in the form and saved with the server\'s own rules');

  await click(`[data-testid="bonus-rule-${newId}"] button`, 'To‘xtatish');
  await wait(`bonusQA.rules.at(-1).is_active === false`);
  await wait(`${live(`[data-testid="bonus-rule-${newId}"] button`)}.some(node => node.textContent.trim() === 'Yoqish')`);
  assert.match(await text(`[data-testid="bonus-rule-${newId}"]`), /To‘xtatilgan/);
  await click(`[data-testid="bonus-rule-${newId}"] button`, 'O‘chirish');
  await wait(`document.body.textContent.includes('butunlay o‘chiriladi')`);
  await click('button', 'Ha, o‘chirish');
  await wait(`bonusQA.rules.length === 2`);
  await wait(`!document.querySelector('[data-testid="bonus-rule-${newId}"]')`);
  // A tier customers already earned from is stopped, not deleted: it has no delete button.
  assert.equal(await browser.evaluate(`${live('[data-testid="bonus-rule-4"] button')}.some(node => node.textContent.trim() === 'O‘chirish')`), false);
  console.log('PASS an unused tier is deleted, one that earned points can only be stopped');

  // 8. The customers' report, one card's ledger, and a correction by hand.
  await click('[role="tablist"] button', 'Mijozlar hisoboti');
  await wait(`Boolean(document.querySelector('[data-testid="bonus-customer-11"]'))`);
  assert.match(await text('[data-testid="bonus-customer-11"]'), /Aziz aka \+998901112233 12 675 12 500 175/);
  assert.equal(await exists('[data-testid="bonus-customer-12"]'), false, 'A customer with no points is not listed');
  assert.match(await text('[data-testid="bonus-report"]'), /Mijozlar 1 Umumiy qoldiq 175/);
  await screenshot('10-mijozlar-hisoboti.png');

  await click('[data-testid="bonus-customer-11"] button', 'Aziz aka');
  await wait(`Boolean(document.querySelector('[data-testid="bonus-entries"] tbody tr'))`);
  const ledger = await text('[data-testid="bonus-entries"]');
  assert.match(ledger, /Ishlatildi Boshqa kassada — −5 000/);
  assert.match(ledger, /Yig‘ildi REC-801 \+175 5 175/);
  assert.match(ledger, /Ishlatildi REC-801 −7 500 5 000/);
  assert.match(await text('[data-testid="bonus-card"]'), /Qoldiq 175 Jami yig‘ildi 12 675 Jami ishlatildi 12 500/);
  await screenshot('11-mijoz-kartasi.png', { height: 1050 });

  // A correction needs a reason, and never takes the balance below zero.
  await type('Tuzatish summasi', '-1000');
  await type('Tuzatish sababi', 'Mijozga uzr so‘raldi');
  await browser.evaluate(`document.querySelector('[data-testid="bonus-correct-save"]').click()`);
  await wait(`document.body.textContent.includes('Qoldiqdan ko‘p ball ayirib bo‘lmaydi')`);
  await type('Tuzatish summasi', '2000');
  await browser.evaluate(`document.querySelector('[data-testid="bonus-correct-save"]').click()`);
  await wait(`bonusQA.entries.at(-1).kind === 'correction'`);
  assert.deepEqual(
    [await browser.evaluate(`bonusQA.entries.at(-1).amount`), await browser.evaluate(`bonusQA.entries.at(-1).balance_after`),
      await browser.evaluate(`bonusQA.entries.at(-1).note`)],
    ['2000.00', '2175.00', 'Mijozga uzr so‘raldi'],
  );
  await wait(`${plain(`document.querySelector('[data-testid="bonus-customer-11"]')?.innerText`)}.includes('2 175')`);
  console.log('PASS the report lists customers with points, the card shows the ledger, a correction is checked');

  // 9. A cashier: no page, but the till still pays with points.
  await setRole('cashier');
  await browser.call('Page.navigate', { url: `${base}/sales/bonus` });
  await wait(`document.body.textContent.includes('“Bonus qoidalarini boshqarish” ruxsati kerak')`);
  assert.equal(await exists('[data-testid="bonus-page"]'), false);
  assert.equal(await browser.evaluate(`bonusQA.requests.some(row => row.path === '/api/v1/sales/bonus/rules/' && bonusQA.role === 'cashier')`), false,
    'The page asks nothing without the permission');
  await openPos();
  await product('Olma 1 kg');
  await cartCount(1);
  await click('button', 'To‘lovga O‘tish');
  await chooseCustomer('Aziz aka');
  // 50% of a 10 000 receipt, and the card holds 2 175.
  await wait(`${plain(`document.querySelector('dialog[open] [data-testid="bonus-use"]')?.textContent`)} === 'Ballarni ishlatish (2 175 so‘m)'`);
  await screenshot('12-kassirda-bonus-ishlaydi.png');
  console.log('PASS a cashier sees no page and still pays with the customer\'s points');

  // 10. A user with neither permission: the till says nothing about points at all.
  await setRole('plain');
  await openPos();
  await product('Olma 1 kg');
  await cartCount(1);
  await click('button', 'To‘lovga O‘tish');
  await wait(`Boolean(document.querySelector('dialog[open] form button[type="submit"]'))`);
  await delay(500);
  assert.equal(await exists('dialog[open] [data-testid="bonus-panel"]'), false);
  assert.equal(await browser.evaluate(`bonusQA.requests.some(row => row.path.startsWith('/api/v1/sales/bonus/') && bonusQA.role === 'plain')`), false,
    'A till without the permission asks nothing about points');
  console.log('PASS a user without the permission sees and asks nothing about points');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('bonus: the card at the till, points as a payment part, the shop\'s share, receipts, the public page, the shift, the Z-report, the tiers page, the customers\' report and a correction work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
