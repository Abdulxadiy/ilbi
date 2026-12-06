// Customer credit limits (F-30) in a real browser against a synthetic API: the checkout shows
// the limit and warns before paying; the server's refusal opens a dialog with the figures; the
// owner confirms past the limit and the second request carries the flag with the same key; a
// cashier is only told who can confirm; a customer who prepaid takes goods on a zero limit;
// the owner sets, changes and removes a limit on the customer's card; a debt collector sees
// it without the edit button. Set DEBT_LIMIT_SHOTS to a folder to save screenshots.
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
const shots = process.env.DEBT_LIMIT_SHOTS;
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
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.debtLimitQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(`${plain(`document.querySelector(${js(selector)})?.textContent`)}.replace(/\\s+/g, ' ').trim()`);
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  // A closed dialog keeps its buttons in the page; they are never the target.
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const hasButton = label => browser.evaluate(`${live('button')}.some(node => node.textContent.trim() === ${js(label)})`);
  const sales = () => browser.evaluate(`debtLimitQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/sales/').map(row => row.body)`);
  const dialogText = () => browser.evaluate(`${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}.replace(/\\s+/g, ' ')`);
  const screenshot = async (name, height = 900) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    if (height !== 900) { await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height, deviceScaleFactor: 1, mobile: false }); await delay(250); }
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const setRole = async role => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`(() => { localStorage.clear(); sessionStorage.setItem('debtLimitQA.role', ${js(role)}); })()`);
  };
  // Five of the 10 000 UZS product in the cart, the checkout open on credit, then a customer.
  const creditCheckout = async customer => {
    // An earlier checkout's cart and choices are drafts of the account: start from none.
    await browser.evaluate(`Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key))`);
    await browser.call('Page.navigate', { url: `${base}/pos` });
    await wait(`Boolean(document.querySelector('.glass-card.interactive'))`);
    for (let i = 0; i < 5; i++) await browser.evaluate(`document.querySelector('.glass-card.interactive').click()`);
    await wait(`JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]')[0]?.quantity == 5`);
    await click('button', 'To‘lovga O‘tish');
    await wait(`Boolean(document.querySelector('dialog[open] form'))`);
    await click('dialog[open] button', 'Nasiya / Qarz');
    await wait(`[...document.querySelectorAll('dialog[open] [role="button"][aria-haspopup="listbox"]')].some(node => node.textContent.includes('Mijozni tanlang'))`);
    await browser.evaluate(`[...document.querySelectorAll('dialog[open] [role="button"][aria-haspopup="listbox"]')].find(node => node.textContent.includes('Mijozni tanlang')).click()`);
    await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes(${js(customer)}))`);
    await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes(${js(customer)})).click()`);
    await wait(`document.querySelector('dialog[open]')?.textContent.includes('O‘zgartirish')`);
  };
  const pay = () => browser.evaluate(`document.querySelector('dialog[open] form button[type="submit"]').click()`);

  // The owner: the checkout warns, the server refuses, the owner confirms.
  await setRole('owner');
  await creditCheckout('Aziz aka');
  await wait(`Boolean(document.querySelector('[data-testid="pos-debt-limit"]'))`);
  const note = await text('[data-testid="pos-debt-limit"]');
  assert.match(note, /Nasiya limiti: 100 000 UZS · Yana berish mumkin: 40 000 UZS/);
  assert.match(note, /qarz 110 000 UZS bo‘ladi va limitdan 10 000 UZS oshadi/);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="pos-debt-limit"]').getAttribute('role')`), 'alert');
  await browser.evaluate(`document.querySelector('[data-testid="pos-debt-limit"]').scrollIntoView({ block: 'center' })`);
  await screenshot('01-kassa-nasiya-limiti-ogohlantirish.png');

  await pay();
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Nasiya limitidan oshadi')`);
  const figures = await dialogText();
  assert.match(figures, /Aziz aka uchun bu nasiya limitdan oshadi/);
  assert.match(figures, /Nasiya limiti100 000 UZS.*Hozirgi qarz60 000 UZS.*Bu savdo50 000 UZS.*Savdodan keyin110 000 UZS.*Limitdan oshadi10 000 UZS/);
  assert.ok(await hasButton('Baribir nasiyaga berish'));
  await screenshot('02-kassa-limitdan-oshirishni-tasdiqlash.png');
  let posted = await sales();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].allow_over_limit, undefined, 'The first attempt asks without the confirmation');
  await click('button', 'Baribir nasiyaga berish');
  await wait(`debtLimitQA.sales.length === 1`);
  posted = await sales();
  assert.equal(posted.length, 2);
  assert.equal(posted[1].allow_over_limit, true);
  assert.equal(posted[1].idempotency_key, posted[0].idempotency_key, 'The confirmation keeps the same key');
  assert.match(posted[1].idempotency_key, /^[0-9a-f-]{36}$/);
  assert.equal(await browser.evaluate(`debtLimitQA.customers[0].debt_balance_uzs`), '110000.00');
  await wait(`document.body.textContent.includes('Sotuv muvaffaqiyatli amalga oshirildi')`);
  console.log('PASS the checkout warns before paying; the owner confirms past the limit with the same key');

  // Cancelling the warning saves nothing and leaves the checkout open (a new page: fresh fixture).
  await creditCheckout('Aziz aka');
  await pay();
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Nasiya limitidan oshadi')`);
  await click('button', 'Bekor qilish');
  await wait(`!(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Nasiya limitidan oshadi')`);
  assert.equal(await browser.evaluate(`debtLimitQA.sales.length`), 0);
  assert.equal((await sales()).length, 1);
  assert.ok(await browser.evaluate(`Boolean(document.querySelector('dialog[open] form button[type="submit"]'))`), 'The checkout stays open');
  console.log('PASS cancelling the warning saves nothing');

  // A customer who left 30 000 with the shop takes goods for 30 000 on a zero limit, not more.
  await browser.evaluate(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await creditCheckout('Dilnoza opa');
  await wait(`Boolean(document.querySelector('[data-testid="pos-debt-limit"]'))`);
  assert.match(await text('[data-testid="pos-debt-limit"]'), /Nasiya limiti: 0 UZS · Yana berish mumkin: 30 000 UZS.*limitdan 20 000 UZS oshadi/);

  // A cashier may sell on credit but not past the limit: only told who can confirm.
  await setRole('cashier');
  await creditCheckout('Aziz aka');
  await pay();
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Nasiya limiti yetmaydi')`);
  const refusal = await dialogText();
  assert.match(refusal, /faqat qarz limitiga ruxsati bor xodim \(masalan, do‘kon egasi\) tasdiqlay oladi/);
  assert.match(refusal, /Nasiya limiti100 000 UZS.*Hozirgi qarz60 000 UZS/);
  assert.equal(await hasButton('Baribir nasiyaga berish'), false);
  await screenshot('03-kassir-limitdan-oshira-olmaydi.png');
  await click('button', 'Tushunarli');
  assert.equal((await sales()).length, 1, 'One refused request, no second one');
  assert.equal(await browser.evaluate(`debtLimitQA.sales.length`), 0);
  // Within the limit the cashier sells on credit as before.
  await browser.evaluate(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await wait(`!document.querySelector('dialog[open]')`);
  console.log('PASS a cashier without the permission is told who can confirm and nothing is saved');

  // The owner's customer card: set, change and remove the limit.
  await setRole('owner');
  await browser.call('Page.navigate', { url: `${base}/debts` });
  await wait(`document.body.textContent.includes('Aziz aka')`);
  await browser.evaluate(`[...document.querySelectorAll('td[title^="Nasiya va xaridlar"]')].find(node => node.textContent.includes('Aziz aka')).click()`);
  await wait(`Boolean(document.querySelector('[data-testid="debt-limit-card"] [data-testid="debt-limit-value"]'))`);
  assert.match(await text('[data-testid="debt-limit-card"]'), /Nasiya limiti.*Limit100 000 UZS.*Yana berish mumkin40 000 UZS.*Hozirgi qarz: 60 000 UZS.*Sessiya Sinov/);
  await click('[data-testid="debt-limit-card"] button', 'Limitni o‘zgartirish');
  await wait(`Boolean(document.querySelector('[data-testid="debt-limit-card"] input[name="limit_uzs"]'))`);
  await browser.evaluate(`(() => {
    const input = document.querySelector('[data-testid="debt-limit-card"] input[name="limit_uzs"]');
    input.focus(); input.select();
  })()`);
  await browser.call('Input.insertText', { text: '150000' });
  await screenshot('04-mijoz-kartasida-limitni-ozgartirish.png');
  await click('[data-testid="debt-limit-card"] button', 'Saqlash');
  await wait(`${plain(`document.querySelector('[data-testid="debt-limit-value"]')?.textContent`)} === '150 000 UZS'`);
  assert.equal(await text('[data-testid="debt-limit-available"]'), '90 000 UZS');
  const put = await browser.evaluate(`debtLimitQA.requests.filter(row => row.method === 'PUT').map(row => row.body)`);
  assert.deepEqual(put, [{ limit_uzs: '150000' }]);
  await screenshot('05-mijoz-kartasida-yangi-limit.png');

  await click('[data-testid="debt-limit-card"] button', 'Limitni o‘zgartirish');
  await click('[data-testid="debt-limit-card"] button', 'Limitni olib tashlash');
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Limitni olib tashlash')`);
  await click('button', 'Olib tashlash');
  await wait(`${plain(`document.querySelector('[data-testid="debt-limit-value"]')?.textContent`)} === 'Belgilanmagan'`);
  assert.match(await text('[data-testid="debt-limit-card"]'), /Nasiya cheklanmagan/);
  assert.ok(await hasButton('Limit belgilash'));
  assert.equal(await browser.evaluate(`debtLimitQA.requests.filter(row => row.method === 'DELETE').length`), 1);
  console.log('PASS the owner sets, changes and removes a limit on the customer card');

  // A debt collector sees the limit and has no button to change it.
  await setRole('collector');
  await browser.call('Page.navigate', { url: `${base}/debts` });
  await wait(`document.body.textContent.includes('Dilnoza opa')`);
  await browser.evaluate(`[...document.querySelectorAll('td[title^="Nasiya va xaridlar"]')].find(node => node.textContent.includes('Dilnoza opa')).click()`);
  await wait(`Boolean(document.querySelector('[data-testid="debt-limit-card"] [data-testid="debt-limit-value"]'))`);
  assert.match(await text('[data-testid="debt-limit-card"]'), /Limit0 UZS.*Nasiya berilmaydi.*Yana berish mumkin30 000 UZS/);
  assert.equal(await hasButton('Limitni o‘zgartirish'), false);
  assert.equal(await hasButton('Limit belgilash'), false);
  console.log('PASS a collector sees the limit read-only');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('debt limits: checkout warning, owner confirmation with the same key, cancel, prepaid zero limit, cashier refusal, customer card and read-only view work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
