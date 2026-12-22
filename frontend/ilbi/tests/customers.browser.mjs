// «Mijoz nasiyalari» customers in a real browser against a synthetic API: the menu row has the
// customer-book mark; the owner adds a customer, edits the name and phone, archives one (a
// debtor is refused), finds it under «Arxiv» and restores it, and deletes customers for good
// (one with receipts keeps its money records, a debtor cannot be deleted); a clerk with the
// customer right adds and archives but sees no delete; a debt collector sees neither. A new
// debtor can be added with an opening debt, without a sale.
// Set CUSTOMERS_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installCustomersFixture } from './browser/customersFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.CUSTOMERS_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installCustomersFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.customersQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const rowAction = (name, marker) => browser.evaluate(`(() => {
    const row = [...document.querySelectorAll('tbody tr')].find(node => node.querySelector('td')?.textContent.includes(${js(name)}));
    const button = row?.querySelector(${js(`[${marker}]`)});
    if (!button) throw Error('Missing ' + ${js(marker)} + ' for ' + ${js(name)});
    button.click();
  })()`);
  const hasRowAction = (name, marker) => browser.evaluate(`Boolean([...document.querySelectorAll('tbody tr')].find(node => node.querySelector('td')?.textContent.includes(${js(name)}))?.querySelector(${js(`[${marker}]`)}))`);
  const rows = () => browser.evaluate(`[...document.querySelectorAll('tbody tr td:first-child')].map(node => node.textContent.replace(/\\s+/g, ' ').trim())`);
  const dialogText = () => browser.evaluate(`${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}.replace(/\\s+/g, ' ')`);
  const requests = (method, pattern) => browser.evaluate(`customersQA.requests.filter(row => row.method === ${js(method)} && new RegExp(${js(pattern)}).test(row.path)).map(row => row.body)`);
  const type = async (selector, value) => {
    // Focus first: the phone field puts its "+998 " in on focus; then replace everything.
    await browser.evaluate(`${live(selector)}.at(-1).focus()`);
    await delay(60);
    await browser.evaluate(`${live(selector)}.at(-1).select()`);
    await browser.call('Input.insertText', { text: value });
  };
  const screenshot = async name => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const openDebts = async role => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`(() => { localStorage.clear(); sessionStorage.setItem('customersQA.role', ${js(role)}); })()`);
    await browser.call('Page.navigate', { url: `${base}/debts` });
    await wait(`document.body.textContent.includes('Dilnoza opa')`);
  };
  const chip = label => click('button', label);

  // The owner: the menu row's mark is the customer book, no longer a bank card.
  await openDebts('owner');
  const mark = await browser.evaluate(`[...document.querySelectorAll('a[href="/debts"]')].map(link => link.querySelector('svg')?.getAttribute('class') || '')`);
  assert.ok(mark.length > 0 && mark.every(name => name.includes('lucide-book-user')), `menu mark: ${mark}`);
  const names = await rows();
  for (const name of ['Aziz aka', 'Bekzod', 'Dilnoza opa']) assert.ok(names.some(row => row.startsWith(name)), name);
  assert.ok(!names.some(row => row.startsWith('Eski hamkor')), 'An archived customer is not in the main list');
  assert.ok(await browser.evaluate(`Boolean(document.querySelector('[data-add-customer]'))`), 'The add button is on the toolbar');
  assert.match(await browser.evaluate(`document.querySelector('[data-add-customer]').textContent`), /Mijoz qo‘shish/);
  for (const marker of ['data-customer-edit', 'data-customer-archive', 'data-customer-delete-open']) {
    assert.ok(await hasRowAction('Bekzod', marker), marker);
  }
  await screenshot('01-mijozlar-royxati.png');
  console.log('PASS the menu row has the customer-book mark; add, edit, archive and delete are on the page');

  // Add a customer.
  await browser.evaluate(`document.querySelector('[data-add-customer]').click()`);
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Yangi mijoz qo‘shish')`);
  await type('#debts-name', 'Gulnora');
  await type('#debts-phone-number', '905556677');
  await type('#debts-phone-number-2', '935556677');
  await screenshot('02-yangi-mijoz.png');
  await click('dialog[open] button[type="submit"]', 'Saqlash');
  await wait(`document.querySelector('tbody')?.textContent.includes('Gulnora')`);
  const [created] = await requests('POST', '^/api/v1/sales/counterparties/$');
  assert.equal(created.name, 'Gulnora');
  assert.equal(created.phone_number, '+998905556677');
  assert.equal(created.phone_number_2, '+998935556677');
  assert.match(await browser.evaluate(`[...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('Gulnora')).textContent`), /\+998905556677\+998935556677/);
  assert.equal(created.opening_debt_uzs, undefined, 'No opening debt typed: none sent');
  console.log('PASS the owner adds a customer');

  // A new debtor without a sale: the opening debt is typed in the same window.
  await browser.evaluate(`document.querySelector('[data-add-customer]').click()`);
  await wait(`Boolean(${live('[data-opening-debt]')}.length)`);
  await type('#debts-name', 'Hamid aka');
  await type('#debts-opening-uzs', '250000');
  await screenshot('08-yangi-qarzdor-boshlangich-qarz.png');
  await click('dialog[open] button[type="submit"]', 'Saqlash');
  await wait(`document.querySelector('tbody')?.textContent.includes('Hamid aka')`);
  const debtor = (await requests('POST', '^/api/v1/sales/counterparties/$')).at(-1);
  assert.equal(debtor.opening_debt_uzs, '250000');
  assert.equal(debtor.phone_number, '', 'A phone is optional');
  assert.equal(debtor.opening_debt_usd, undefined);
  assert.match(await browser.evaluate(`[...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('Hamid aka')).textContent.replace(/[\u00a0\u202f]/g, ' ')`), /Qarzdor.*250 000 UZS/);
  console.log('PASS a new debtor is added with an opening debt, without a sale');

  // Edit the name and the phone.
  await rowAction('Gulnora', 'data-customer-edit');
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Mijozni tahrirlash: Gulnora')`);
  assert.equal(await browser.evaluate(`document.querySelector('#debts-phone-number').disabled`), false, 'The phone can be changed');
  await type('#debts-name', 'Gulnora opa');
  await type('#debts-phone-number', '905556688');
  await screenshot('03-mijozni-tahrirlash.png');
  await click('dialog[open] button[type="submit"]', 'Saqlash');
  await wait(`document.querySelector('tbody')?.textContent.includes('Gulnora opa')`);
  const [patch] = await requests('PATCH', '^/api/v1/sales/counterparties/\\d+/$');
  assert.equal(patch.name, 'Gulnora opa');
  assert.equal(patch.phone_number, '+998905556688');
  console.log('PASS the owner edits the name and the phone');

  // A debtor is not archived: told why, nothing is sent.
  await rowAction('Aziz aka', 'data-customer-archive');
  await wait(`document.body.textContent.includes('avval qarz yoki ortiqcha to‘lovni yoping')`);
  assert.equal((await requests('DELETE', '/counterparties/21/$')).length, 0);

  // Archive Bekzod, find him under «Arxiv», restore him.
  await rowAction('Bekzod', 'data-customer-archive');
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Mijozni arxivlash')`);
  assert.match(await dialogText(), /cheklari va to‘lov tarixi to‘liq saqlanadi/);
  await click('dialog[open] button', 'Arxivlash');
  await wait(`!document.querySelector('tbody')?.textContent.includes('Bekzod')`);
  assert.equal((await requests('DELETE', '/counterparties/22/$')).length, 1);
  await chip('Arxiv (2)');
  await wait(`document.querySelector('tbody')?.textContent.includes('Bekzod') && document.querySelector('tbody')?.textContent.includes('Eski hamkor')`);
  assert.ok(await browser.evaluate(`customersQA.requests.some(row => row.method === 'GET' && row.query.includes('active=false'))`));
  assert.match(await browser.evaluate(`document.querySelector('tbody').textContent`), /Arxivda/);
  assert.equal(await hasRowAction('Bekzod', 'data-customer-edit'), false);
  await screenshot('04-arxiv.png');
  await rowAction('Bekzod', 'data-customer-restore');
  await wait(`!document.querySelector('tbody')?.textContent.includes('Bekzod')`);
  assert.deepEqual((await requests('PATCH', '/counterparties/22/$')), [{ is_active: true }]);
  console.log('PASS archive refuses a debtor, keeps the customer under «Arxiv», and restores him');

  // Delete for good a customer with receipts (the archived «Eski hamkor»).
  await rowAction('Eski hamkor', 'data-customer-delete-open');
  await wait(`Boolean(document.querySelector('[data-delete-mode="erase"]'))`);
  const erase = await dialogText();
  assert.match(erase, /1 ta chek va 0 ta qarz to‘lovi/);
  assert.match(erase, /«O‘chirilgan mijoz» nomi bilan qoladi/);
  assert.match(erase, /Buni qaytarib bo‘lmaydi/);
  assert.equal(await browser.evaluate(`${live('button')}.find(node => node.textContent.includes('Butunlay o‘chirish')).disabled`), true, 'Needs the tick first');
  await screenshot('05-ochirish-tarixi-bor.png');
  await browser.evaluate(`${live('[data-customer-delete] input[type="checkbox"]')}.at(-1).click()`);
  await click('dialog[open] button', 'Butunlay o‘chirish');
  await wait(`!document.querySelector('tbody')?.textContent.includes('Eski hamkor')`);
  assert.equal((await requests('POST', '/counterparties/24/delete/$')).length, 1);
  await chip('Barchasi');
  await wait(`document.querySelector('tbody')?.textContent.includes('Dilnoza opa')`);
  console.log('PASS a customer with receipts is deleted for good and leaves every list');

  // A customer without history: removed completely. Offered «Arxivlash» beside it.
  await rowAction('Dilnoza opa', 'data-customer-delete-open');
  await wait(`Boolean(document.querySelector('[data-delete-mode="remove"]'))`);
  assert.match(await dialogText(), /chek ham, qarz to‘lovi ham yo‘q: to‘liq o‘chiriladi/);
  assert.match(await dialogText(), /«Arxivlash»ni tanlang/);
  await screenshot('06-ochirish-tarixi-yoq.png');
  await browser.evaluate(`${live('[data-customer-delete] input[type="checkbox"]')}.at(-1).click()`);
  await click('dialog[open] button', 'Butunlay o‘chirish');
  await wait(`!document.querySelector('tbody')?.textContent.includes('Dilnoza opa')`);
  assert.equal(await browser.evaluate(`customersQA.customers.some(row => row.id === 23)`), false);

  // A debtor cannot be deleted: the reason, no delete button.
  await rowAction('Aziz aka', 'data-customer-delete-open');
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Avval hisobni yoping')`);
  assert.equal(await browser.evaluate(`${live('button')}.some(node => node.textContent.includes('Butunlay o‘chirish'))`), false);
  await screenshot('07-qarzdorni-ochirib-bolmaydi.png');
  assert.equal((await requests('POST', '/counterparties/21/delete/$')).length, 0);
  await click('dialog[open] button', 'Bekor qilish');
  console.log('PASS a customer without history is removed; a debtor cannot be deleted');

  // A clerk with the customer right: adds, edits, archives; no delete anywhere.
  await openDebts('clerk');
  assert.ok(await browser.evaluate(`Boolean(document.querySelector('[data-add-customer]'))`));
  await browser.evaluate(`document.querySelector('[data-add-customer]').click()`);
  await wait(`Boolean(${live('[data-opening-debt]')}.length)`);
  await browser.evaluate(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await wait(`!document.querySelector('dialog[open]')`);
  assert.ok(await hasRowAction('Dilnoza opa', 'data-customer-edit'));
  assert.ok(await hasRowAction('Dilnoza opa', 'data-customer-archive'));
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-customer-delete-open]'))`), false);
  await browser.evaluate(`[...document.querySelectorAll('td[title^="Nasiya va xaridlar"]')].find(node => node.textContent.includes('Dilnoza opa')).click()`);
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Arxivlash')`);
  assert.equal(await browser.evaluate(`${live('button')}.some(node => node.textContent.trim() === 'O‘chirish')`), false);
  console.log('PASS a clerk adds, edits and archives but cannot delete for good');

  // A debt collector: no customer management at all.
  await openDebts('collector');
  for (const marker of ['data-add-customer', 'data-customer-edit', 'data-customer-archive', 'data-customer-delete-open']) {
    assert.equal(await browser.evaluate(`Boolean(document.querySelector(${js(`[${marker}]`)}))`), false, marker);
  }
  console.log('PASS a debt collector sees no add, edit, archive or delete');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('customers: menu mark, add, edit (phone too), archive and restore, delete for good and role limits work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
