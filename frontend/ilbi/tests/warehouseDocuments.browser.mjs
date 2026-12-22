// Warehouse documents in a real browser against a synthetic API: the list and its kind
// and payment filters, scanning into a draft (repeat scans, overlapping scans, unknown codes,
// a choice by name), the supplier quick-add, saving without a reload, the whole-piece check,
// completing with one idempotency key, paying the finished intake, cancelling a draft, the
// supplier directory with balances, a payment whose answer is lost and is sent again with
// the same key, the reconciliation statement and an owner's correction, new sale prices on an
// intake (a markup with rounding, the Ulgurji 2 column opened by its checkbox, the prices set
// on completion), and a clerk who sees neither purchase prices nor suppliers, cannot change sale
// prices, and cannot wipe a saved price by re-saving.
// Set DOCUMENTS_SHOTS to a folder for a screenshot of the suppliers' Excel dialog.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDocumentsFixture } from './browser/documentsFixture.js';
import { presetRange } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

// The fixture dates its documents today (UTC), shown as DD.MM.YYYY.
const FIXTURE_DAY = new Date().toISOString().slice(0, 10).split('-').reverse().join('.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const SEARCH = '[data-testid="document-variant-search"]';
const NUMBERS = `[...document.querySelectorAll('[data-testid="warehouse-documents"] tbody tr strong')].map(node => node.textContent).join(',')`;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDocumentsFixture.toString()})()` });

  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.documentsQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const js = value => JSON.stringify(value);
  const text = selector => browser.evaluate(`(document.querySelector(${js(selector)})?.textContent || '').replace(/\\u00a0/g, ' ').trim()`);
  const setValue = (expression, value) => browser.evaluate(`(() => {
    const input = ${expression};
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const byLabel = label => `[...document.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent === ${js(label)}).querySelector('input, textarea')`;
  const lineInput = (name, field) => `[...document.querySelectorAll('[data-testid="document-lines"] tbody tr')].find(row => row.textContent.includes(${js(name)})).querySelector('input[aria-label$=${js(': ' + field)}]')`;
  const enter = () => browser.evaluate(`document.querySelector(${js(SEARCH)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  const scan = async code => { await setValue(`document.querySelector(${js(SEARCH)})`, code); await enter(); };
  // A closed confirm dialog keeps its buttons in the page; they are never the target.
  const click = (selector, label) => browser.evaluate(`[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])') && node.textContent.trim().includes(${js(label)})).at(-1).click()`);
  const quantities = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="document-lines"] tbody tr')].filter(row => row.querySelector('input')).map(row => row.querySelector('strong').textContent + ' / ' + row.querySelector('input[aria-label$=": miqdor"]').value)`);
  const requests = (method, pattern) => browser.evaluate(`documentsQA.requests.filter(row => row.method === ${js(method)} && new RegExp(${js(pattern)}).test(row.path + row.query))`);
  const headers = () => browser.evaluate(`[...document.querySelectorAll('table.data-table thead th')].map(node => node.textContent.trim()).filter(Boolean)`);
  const toasts = () => browser.evaluate(`(document.querySelector('.toast-container')?.textContent || '').replace(/\\u00a0/g, ' ')`);
  // CustomSelect keeps a native select for automation; plain selects are set the same way.
  const choose = (selectExpression, value) => browser.evaluate(`(() => {
    const select = ${selectExpression};
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${js(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const selectWith = optionValue => `[...document.querySelectorAll('select')].filter(node => !node.closest('dialog:not([open])')).find(node => [...node.options].some(option => option.value === ${js(optionValue)}))`;

  // The list asks for one page and filters by kind on the server.
  await browser.call('Page.navigate', { url: `${base}/inventory/documents` });
  await wait(`${NUMBERS} === 'KR-00002,HC-00001,KR-00001'`, 750);
  const rowText = await browser.evaluate(`[...document.querySelectorAll('[data-testid="warehouse-documents"] tbody tr')].map(row => row.textContent.replace(/\\u00a0/g, ' '))`);
  assert.match(rowText[2], /Asl Ta’minot MCHJ.*F-12.*1 500 000 UZS/, 'A completed intake shows its supplier, invoice and sum');
  assert.match(rowText[1], /Qoralama.*37 500 UZS/, 'A write-off draft is valued at the last purchase price');
  assert.match(rowText[2], /1 500 000 UZSNasiya · muddati o‘tgan/, 'An unpaid intake past its due date says so');
  assert.ok((await headers()).includes('Nasiya / naqd'));
  await click('[role="tab"]', 'Hisobdan chiqarish');
  await wait(`${NUMBERS} === 'HC-00001'`);
  const listQueries = (await requests('GET', '^/api/v1/inventory/documents/\\?')).map(row => row.query).filter((query, index, all) => query !== all[index - 1]);
  assert.deepEqual(listQueries, ['?kind=all&status=all&page=1&page_size=20', '?kind=write_off&status=all&page=1&page_size=20']);
  // Intakes still to be paid after their due date.
  await click('[role="tab"]', 'Hammasi');
  await choose(selectWith('overdue'), 'overdue');
  await wait(`${NUMBERS} === 'KR-00001'`);
  assert.ok((await requests('GET', '^/api/v1/inventory/documents/\\?')).some(row => row.query === '?kind=all&status=all&payment=overdue&page=1&page_size=20'));
  // Any days on the calendar; the list's Excel file is made with the same filters.
  const week = presetRange('week', shopDayKey());
  await click('[data-testid="date-range-filter"] button', '7 kun');
  await wait(`documentsQA.requests.some(row => row.path === '/api/v1/inventory/documents/' && row.query.includes('date_from=${week.dateFrom}&date_to=${week.dateTo}'))`);
  await wait(`${NUMBERS} === 'KR-00001'`);
  await click('button', 'Excel: hujjatlar');
  await wait(`documentsQA.requests.some(row => row.path === '/api/v1/inventory/documents/export/')`);
  const [exported] = await requests('GET', '^/api/v1/inventory/documents/export/');
  assert.equal(exported.query, `?date_from=${week.dateFrom}&date_to=${week.dateTo}&payment=overdue`);
  await click('[data-testid="date-range-filter"] button', 'Barcha vaqt');
  await wait(`documentsQA.requests.filter(row => row.path === '/api/v1/inventory/documents/').at(-1).query === '?kind=all&status=all&payment=overdue&page=1&page_size=20'`);

  // A new intake: the cursor starts in the search box and stays there after each scan.
  await click('button', 'Yangi kirim');
  await wait(`document.querySelector('[data-testid="document-editor"] h2')?.textContent.trim() === 'Kirim (yangi)'`);
  await wait(`document.activeElement?.dataset.testid === 'document-variant-search'`);
  await scan('00051');
  await wait(`document.querySelectorAll('[data-testid="document-lines"] tbody input[aria-label$=": miqdor"]').length === 1 && ${lineInput('Qoralama mahsuloti', 'asl narx')}.value === '5000'`);
  assert.equal(await browser.evaluate(`document.activeElement?.dataset.testid`), 'document-variant-search', 'A scanner can send the next code at once');
  await scan('00051');
  await wait(`${lineInput('Qoralama mahsuloti', 'miqdor')}.value === '2'`);

  // Two scans whose lookups overlap on a slow line: both land, and the second code is not erased.
  await browser.evaluate('documentsQA.lookupDelay = 250');
  await scan('00052');
  await scan('00051');
  await wait(`document.querySelectorAll('[data-testid="document-lines"] tbody input[aria-label$=": miqdor"]').length === 2 && ${lineInput('Qoralama mahsuloti', 'miqdor')}.value === '3'`);
  assert.deepEqual(await quantities(), ['Qoralama mahsuloti / 3', 'Guruch / 1']);
  await wait(`${lineInput('Lazer', 'asl narx')}.value === '15000'`);
  await browser.evaluate('documentsQA.lookupDelay = 0');

  // An unknown code gives a message and comes back to the box to be corrected.
  await scan('99999');
  await wait(`document.querySelector(${js(SEARCH)}).value === '99999'`);
  assert.match(await toasts(), /Tovar topilmadi/);
  await setValue(`document.querySelector(${js(SEARCH)})`, '');

  // A name with several matches opens the list; the chosen product takes the cursor to its quantity.
  await scan('Guruch');
  await wait(`document.querySelectorAll('#document-variant-results [role="option"]').length === 2`);
  await browser.evaluate(`[...document.querySelectorAll('#document-variant-results [role="option"]')].find(node => node.textContent.includes('Devzira')).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await wait(`document.querySelectorAll('[data-testid="document-lines"] tbody input[aria-label$=": miqdor"]').length === 3`);
  await wait(`document.activeElement === ${lineInput('Devzira', 'miqdor')}`);
  assert.equal(await browser.evaluate(`${lineInput('Devzira', 'asl narx')}.value`), '', 'No earlier purchase, no price');

  // The supplier quick-add shows the server's field error, then selects the new card.
  await browser.evaluate(`document.querySelector('button[aria-label="Yangi ta’minotchi qo‘shish"]').click()`);
  await wait(`Boolean(${byLabel('Nomi *')})`);
  await setValue(byLabel('Nomi *'), 'Yangi Ta’minot');
  await setValue(byLabel('STIR (9 xonali) yoki JSHSHIR (14 xonali)'), '1234');
  await browser.evaluate(`${byLabel('Nomi *')}.form.requestSubmit()`);
  await wait(`[...document.querySelectorAll('.field-error')].some(node => node.textContent.includes('STIR 9 xonali'))`);
  await setValue(byLabel('STIR (9 xonali) yoki JSHSHIR (14 xonali)'), '123456789');
  await browser.evaluate(`${byLabel('Nomi *')}.form.requestSubmit()`);
  await wait(`!document.querySelector('.field-error') && document.querySelector('[data-testid="document-editor"]').textContent.includes('Yangi Ta’minot · STIR 123456789')`);

  // Header and prices, then the first save: a number, the new address, and no second load.
  await setValue(byLabel('Faktura (nakladnoy) raqami'), 'F-77');
  await setValue(byLabel('To‘lov muddati'), '2026-12-01');
  await setValue(lineInput('Devzira', 'miqdor'), '0,75');
  await setValue(lineInput('Devzira', 'asl narx'), '20 000');
  assert.equal(await text('[data-testid="document-cost-total"]'), '45 000 UZS');

  // New sale prices: cost + 20 %, rounded up to 500; Lazer's minimum by hand; the markup shows.
  await setValue(`document.querySelector('input[aria-label="Ustama foizi"]')`, '20');
  await choose(`document.querySelector('[data-testid="intake-price-tools"] select')`, '500');
  await click('[data-testid="intake-price-tools"] button', 'Hisoblash');
  await wait(`${lineInput('Devzira', 'yangi sotuv narxi')}.value === '24000'`);
  assert.equal(await browser.evaluate(`${lineInput('Qoralama mahsuloti', 'yangi sotuv narxi')}.value`), '6000');
  assert.equal(await browser.evaluate(`${lineInput('Lazer', 'yangi sotuv narxi')}.value`), '18000');
  assert.match(await toasts(), /3 ta qatorga sotuv narxi hisoblandi/);
  const devzira = await browser.evaluate(`[...document.querySelectorAll('[data-testid="document-lines"] tbody tr')].find(row => row.textContent.includes('Devzira')).textContent.replace(/\u00a0/g, ' ')`);
  assert.match(devzira, /hozir 26 000 UZS.*ustama \+20%/);
  assert.ok((await headers()).includes('Sotuv narxi'));
  // Ulgurji 2 (price_min since v2.2.0) is the owner's own cheapest price: no ceiling, its column
  // opens with the checkbox, between the asl narx and the sale price.
  assert.equal(await browser.evaluate(`Boolean(${lineInput('Lazer', 'yangi ulgurji 2')})`), false);
  await click('[data-testid="intake-price-tools"] label', 'Ulgurji 1 va Ulgurji 2 ni ham yozish');
  await wait(`Boolean(${lineInput('Lazer', 'yangi ulgurji 2')})`);
  const priceHeaders = (await headers()).filter(name => ['Asl narx', 'Ulgurji 2', 'Ulgurji 1', 'Sotuv narxi'].includes(name));
  assert.deepEqual(priceHeaders, ['Asl narx', 'Ulgurji 2', 'Ulgurji 1', 'Sotuv narxi']);
  await setValue(lineInput('Qoralama mahsuloti', 'yangi ulgurji 2'), '5500');
  await setValue(lineInput('Lazer', 'yangi ulgurji 2'), '17500');
  await setValue(lineInput('Devzira', 'yangi ulgurji 2'), '23000');
  await click('button', 'Qoralamani saqlash');
  await wait(`location.pathname === '/inventory/documents/6' && document.querySelector('[data-testid="document-editor"] h2').textContent.trim() === 'Kirim KR-00003'`);
  const [created] = await requests('POST', '^/api/v1/inventory/documents/$');
  assert.match(created.body.idempotency_key, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ ...created.body, idempotency_key: 'uuid' }, {
    kind: 'intake', idempotency_key: 'uuid', supplier_id: 4, invoice_number: 'F-77', invoice_date: null, payment_due_on: '2026-12-01', note: '',
    payment_terms: 'credit', payment_method: '', paid_now_amount: null, paid_now_currency: '',
    lines: [
      { product_variant_id: 51, quantity: '3', note: '', cost_price: '5000', batch_code: '', expires_on: null, new_price_recommended: '6000', new_price_min: '5500', new_price_partner: null },
      { product_variant_id: 52, quantity: '1', note: '', cost_price: '15000', batch_code: '', expires_on: null, new_price_recommended: '18000', new_price_min: '17500', new_price_partner: null },
      { product_variant_id: 53, quantity: '0.75', note: '', cost_price: '20000', batch_code: '', expires_on: null, new_price_recommended: '24000', new_price_min: '23000', new_price_partner: null },
    ],
  });
  assert.match(await toasts(), /Qoralama saqlandi/);
  await delay(300);
  assert.deepEqual(await requests('GET', '^/api/v1/inventory/documents/6/$'), [], 'The editor keeps the draft it has just saved');

  // A piece-counted product cannot be completed with half a piece; nothing is sent.
  await setValue(lineInput('Qoralama mahsuloti', 'miqdor'), '1,5');
  await click('button', 'Yakunlash');
  await wait(`/butun son/.test(document.querySelector('.toast-container')?.textContent || '')`);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('dialog[open]'))`), false);
  assert.deepEqual(await requests('POST', 'complete/$'), []);

  // Completing saves the change first, then sends one key; the document becomes read-only.
  await setValue(lineInput('Qoralama mahsuloti', 'miqdor'), '3');
  await setValue(byLabel('Izoh'), 'Tekshirildi');
  await click('button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Yakunlash');
  await wait(`!document.querySelector(${js(SEARCH)}) && document.querySelector('[data-testid="document-editor"]').textContent.includes('Yakunlangan')`);
  const [patched] = await requests('PATCH', '^/api/v1/inventory/documents/6/$');
  assert.equal(patched.body.note, 'Tekshirildi');
  assert.deepEqual(patched.body.lines.map(line => line.id), [100 + 3, 100 + 4, 100 + 5], 'Saved lines go back with their ids');
  const completions = await requests('POST', '^/api/v1/inventory/documents/6/complete/$');
  assert.equal(completions.length, 1);
  assert.match(completions[0].body.idempotency_key, /^[0-9a-f-]{36}$/);
  assert.equal(await text('[data-testid="document-cost-total"]'), '45 000 UZS');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="document-lines"] input').length`), 0);
  // Completing set the new prices on the products; the read-only lines say so.
  assert.deepEqual(await browser.evaluate(`documentsQA.variants.map(variant => [variant.id, variant.price_recommended, variant.price_min])`),
    [[51, '6000.00', '5500.00'], [52, '18000.00', '17500.00'], [53, '24000.00', '23000.00']]);
  assert.match(await text('[data-testid="document-lines"] tbody'), /yangi narx/);
  assert.equal(await text('[data-testid="document-header"]'), 'Ta’minotchiYangi Ta’minot · STIR 123456789Faktura (nakladnoy)№ F-77To‘lov muddati01.12.2026IzohTekshirildi', 'A completed document reads as text, not as disabled inputs');
  const sheet = await text('#printable-warehouse-document');
  for (const part of ['KR-00003', 'Yangi Ta’minot', '123456789', 'F-77', 'Devzira', '45 000 UZS']) assert.ok(sheet.includes(part), `The A4 sheet shows ${part}`);

  // The finished intake is now owed to its supplier; part of it is paid from the document.
  await wait(`(document.querySelector('[data-testid="document-payment"]')?.textContent || '').includes('muddati o‘tgan')`);
  assert.equal(await text('[data-testid="document-payment-left"]'), '45 000 UZS');
  await click('[data-testid="document-payment"] button', 'To‘lash');
  await wait(`document.querySelector('[data-testid="supplier-payment-form"] input[aria-label="Summa"]')?.value === '45000.00'`);
  assert.equal(await text('[data-testid="payment-balance"]'), 'Hozirgi holat: Qarzimiz: 45 000 UZS');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="supplier-payment-form"] select').disabled`), true, 'The document being paid is fixed');
  await setValue(`document.querySelector('[data-testid="supplier-payment-form"] input[aria-label="Summa"]')`, '20000');
  await choose(`document.querySelector('[data-testid="supplier-payment-form"] select[aria-label="To‘lov usuli"]')`, 'bank');
  await setValue(`document.querySelector('[data-testid="supplier-payment-form"] input[placeholder^="Masalan"]')`, 'PP-15');
  await click('[data-testid="supplier-payment-form"] button[type="submit"]', 'To‘lovni yozish');
  await wait(`document.querySelector('[data-testid="document-payment-left"]')?.textContent.replace(/\\u00a0/g, ' ') === '25 000 UZS'`);
  const [paid] = await requests('POST', 'supplier-directory/4/payments/$');
  assert.match(paid.body.idempotency_key, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ ...paid.body, idempotency_key: 'uuid' }, { direction: 'payment', amount: '20000.00', currency: 'UZS', method: 'bank', note: 'PP-15', document_id: 6, idempotency_key: 'uuid' });
  assert.match(await text('[data-testid="document-payment"]'), /To‘langan: 20 000 UZS/);
  assert.match(await toasts(), /To‘lov yozildi\. Qarzimiz: 25 000 UZS/);

  // Cancelling a draft keeps it in the list with its reason.
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/2` });
  await wait(`document.querySelector('[data-testid="document-editor"] h2')?.textContent.trim() === 'Hisobdan chiqarish HC-00001'`, 750);
  await click('button', 'Bekor qilish');
  await wait(`Boolean(${byLabel('Sabab (ixtiyoriy)')})`);
  await setValue(byLabel('Sabab (ixtiyoriy)'), 'Xato tuzilgan');
  await click('.btn-danger', 'Bekor qilish');
  await wait(`document.querySelector('[data-testid="document-editor"] [role="status"]')?.textContent.includes('Xato tuzilgan')`);
  assert.deepEqual((await requests('POST', 'cancel/$')).map(row => row.body), [{ reason: 'Xato tuzilgan' }]);

  // The supplier directory: cards from intake history, a checked new card, archive and search.
  const supplierNames = `[...document.querySelectorAll('[data-testid="suppliers-page"] tbody tr strong')].map(node => node.textContent).join(',')`;
  await browser.call('Page.navigate', { url: `${base}/suppliers` });
  await wait(`${supplierNames} === 'Asl Ta’minot MCHJ' && document.querySelector('[data-testid="suppliers-page"] [role="status"]')?.textContent.includes('2 ta ta’minotchi nomi')`, 750);
  await click('button', 'Kirim tarixidan qo‘shish');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Qo‘shish');
  await wait(`${supplierNames} === 'Asl Ta’minot MCHJ,Bozor Ulgurji,Eski Ta’minot' && !document.querySelector('[data-testid="suppliers-page"] [role="status"]')`);
  assert.match(await toasts(), /2 ta ta’minotchi qo‘shildi/);
  await click('button', 'Yangi ta’minotchi');
  await wait(`Boolean(${byLabel('STIR yoki JSHSHIR')})`);
  await setValue(byLabel('Nomi *'), 'Toza Suv MCHJ');
  await setValue(byLabel('STIR yoki JSHSHIR'), '12');
  await browser.evaluate(`${byLabel('Nomi *')}.form.requestSubmit()`);
  await wait(`[...document.querySelectorAll('.field-error')].some(node => node.textContent.includes('STIR 9 xonali'))`);
  await setValue(byLabel('STIR yoki JSHSHIR'), '123456789');
  await browser.evaluate(`${byLabel('Nomi *')}.form.requestSubmit()`);
  await wait(`${supplierNames} === 'Asl Ta’minot MCHJ,Bozor Ulgurji,Eski Ta’minot,Toza Suv MCHJ'`);
  await browser.evaluate(`document.querySelector('button[aria-label="Asl Ta’minot MCHJ: arxivlash"]').click()`);
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Arxivlash');
  await wait(`${supplierNames} === 'Bozor Ulgurji,Eski Ta’minot,Toza Suv MCHJ'`);
  assert.deepEqual((await requests('POST', 'supplier-directory/3/active/$')).map(row => row.body), [{ is_active: false }]);
  await setValue(`document.querySelector('input[aria-label="Ta’minotchi qidirish"]')`, '1234');
  await wait(`${supplierNames} === 'Toza Suv MCHJ'`);
  assert.ok((await requests('GET', 'supplier-directory/\\?')).some(row => row.query === '?search=1234&active=true&page=1&page_size=20'));

  // Money: what is owed in total, and who is owed, archived cards included.
  const summaryText = await text('[data-testid="supplier-summary"]');
  for (const part of ['Ta’minotchilarga qarzimiz1 500 000 UZS1 ta ta’minotchi', 'Ta’minotchilarda haqqimiz00 ta ta’minotchi', 'Muddati o‘tgan qarzimiz1 500 000 UZS1 ta qabul']) {
    assert.ok(summaryText.includes(part), `Summary: ${summaryText}`);
  }
  await setValue(`document.querySelector('input[aria-label="Ta’minotchi qidirish"]')`, '');
  await choose(selectWith('false'), 'all');
  await choose(selectWith('owed'), 'owed');
  // The cleared search settles after its debounce; the list then asks for owed balances only.
  await wait(`documentsQA.requests.some(row => row.query === '?active=all&balance=owed&page=1&page_size=20')`);
  await wait(`${supplierNames} === 'Asl Ta’minot MCHJ'`);
  assert.equal(await text('[data-testid="supplier-balance"]'), '1 500 000 UZS qarzimiz');

  // A cash payment whose answer is lost: sent again, it keeps its key and is written once.
  await browser.evaluate(`document.querySelector('button[aria-label="Asl Ta’minot MCHJ: to‘lash"]').click()`);
  await wait(`[...document.querySelectorAll('[data-testid="supplier-payment-form"] option')].some(node => node.textContent.replace(/\\u00a0/g, ' ').includes('KR-00001 · ${FIXTURE_DAY} · qoldi 1 500 000 UZS'))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="supplier-payment-form"] select[aria-label="To‘lov usuli"]').value`), 'cash');
  assert.match(await text('[data-testid="supplier-payment-form"]'), /ochiq kassa smenasidan “Ta’minotchiga to‘lov” xarajati/);
  await setValue(`document.querySelector('[data-testid="supplier-payment-form"] input[aria-label="Summa"]')`, '500 000');
  await browser.evaluate('documentsQA.dropNextPayment = true');
  await click('[data-testid="supplier-payment-form"] button[type="submit"]', 'To‘lovni yozish');
  await wait(`documentsQA.requests.filter(row => row.path.endsWith('/payments/')).length === 1 && !document.querySelector('[data-testid="supplier-payment-form"] button[type="submit"]').disabled`);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('dialog[open] [data-testid="supplier-payment-form"]'))`), true, 'The form stays open after a lost answer');
  await click('[data-testid="supplier-payment-form"] button[type="submit"]', 'To‘lovni yozish');
  await wait(`!document.querySelector('dialog[open] [data-testid="supplier-payment-form"]')`);
  const cashPayments = await requests('POST', 'supplier-directory/3/payments/$');
  assert.equal(cashPayments.length, 2);
  assert.equal(cashPayments[0].body.idempotency_key, cashPayments[1].body.idempotency_key, 'The retry keeps the key');
  assert.deepEqual({ ...cashPayments[1].body, idempotency_key: 'uuid' }, { direction: 'payment', amount: '500000.00', currency: 'UZS', method: 'cash', note: '', idempotency_key: 'uuid' });
  assert.equal(await browser.evaluate(`documentsQA.ledger.filter(entry => entry.kind === 'payment').length`), 1);
  await wait(`document.querySelector('[data-testid="supplier-balance"]')?.textContent.replace(/\\u00a0/g, ' ') === '1 000 000 UZS qarzimiz'`);
  await wait(`(document.querySelector('[data-testid="supplier-summary"]')?.textContent || '').replace(/\\u00a0/g, ' ').includes('Ta’minotchilarga qarzimiz1 000 000 UZS')`);

  // The reconciliation statement: running balance, A4 sheet, Excel and an owner's correction.
  await browser.evaluate(`document.querySelector('button[aria-label="Asl Ta’minot MCHJ: hisob-kitob (akt-sverka)"]').click()`);
  await wait(`document.querySelectorAll('[data-testid="statement-rows"] tbody tr').length === 2`);
  const statementRows = await browser.evaluate(`[...document.querySelectorAll('[data-testid="statement-rows"] tbody tr')].map(row => row.textContent.replace(/\\u00a0/g, ' '))`);
  assert.match(statementRows[0], /Kirim hujjati.*KR-00001.*1 500 000 UZS.*1 500 000 UZS qarzimiz/);
  assert.match(statementRows[1], /Ta’minotchiga to‘lovKassadan naqd.*500 000 UZS.*1 000 000 UZS qarzimiz/);
  const statementSheet = await text('#printable-supplier-statement');
  for (const part of ['akt-sverka', 'Asl Ta’minot MCHJ', 'STIR 301234567', 'Davr oxirida (UZS): 1 000 000 UZS — do‘kon ta’minotchiga qarzdor']) {
    assert.ok(statementSheet.includes(part), `The statement sheet shows ${part}`);
  }
  await click('[data-testid="supplier-statement"] button', 'Excel');
  await wait(`documentsQA.requests.some(row => row.path.endsWith('/ledger/export/'))`);
  await click('[data-testid="supplier-statement"] button', 'Eski qarz / tuzatish');
  await wait(`Boolean(document.querySelector('[data-testid="supplier-correction-form"]'))`);
  await choose(selectWith('down'), 'down');
  await setValue(`document.querySelector('input[aria-label="Tuzatish summasi"]')`, '1000');
  await setValue(`document.querySelector('input[aria-label="Tuzatish sababi"]')`, 'Akt bo‘yicha farq');
  await click('[data-testid="supplier-correction-form"] button[type="submit"]', 'Yozish');
  await wait(`document.querySelectorAll('[data-testid="statement-rows"] tbody tr').length === 3`);
  const [corrected] = await requests('POST', 'supplier-directory/3/corrections/$');
  assert.deepEqual({ ...corrected.body, idempotency_key: 'uuid' }, { kind: 'correction', amount: '-1000.00', currency: 'UZS', note: 'Akt bo‘yicha farq', occurred_on: null, idempotency_key: 'uuid' });
  assert.match((await browser.evaluate(`[...document.querySelectorAll('[data-testid="statement-rows"] tbody tr')].at(-1).textContent`)).replace(/\u00a0/g, ' '), /Tuzatish.*1 000 UZS.*999 000 UZS qarzimiz/);
  await wait(`document.querySelector('[data-testid="supplier-balance"]')?.textContent.replace(/\\u00a0/g, ' ') === '999 000 UZS qarzimiz'`);
  // The statement's own calendar: a preset asks the ledger for its days.
  const month = presetRange('month', shopDayKey());
  await click('[data-testid="supplier-statement"] [data-testid="date-range-filter"] button', 'Shu oy');
  await wait(`documentsQA.requests.some(row => row.path === '/api/v1/inventory/supplier-directory/3/ledger/' && row.query.includes('date_from=${month.dateFrom}&date_to=${month.dateTo}'))`);
  await browser.evaluate(`document.querySelector('dialog[open] button[aria-label="Yopish"]').click()`);
  await wait(`!document.querySelector('dialog[open]')`);

  // A new card that starts with what the supplier owes us; its money form opens on "gave back".
  const shot = async (name, width = 1440) => {
    if (!process.env.DOCUMENTS_SHOTS) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    if (width !== 1440) await browser.call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: true });
    await delay(300);
    const image = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.DOCUMENTS_SHOTS, name), Buffer.from(image.data, 'base64'));
    if (width !== 1440) await browser.call('Emulation.clearDeviceMetricsOverride');
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  await click('button', 'Yangi ta’minotchi');
  await wait(`Boolean(document.querySelector('select[aria-label="Hozirgi hisob"]'))`);
  await setValue(byLabel('Nomi *'), 'Haqdor Savdo');
  await choose(`document.querySelector('select[aria-label="Hozirgi hisob"]')`, 'advance');
  await wait(`Boolean(document.querySelector('input[aria-label="Hozirgi hisob summasi"]'))`);
  await setValue(`document.querySelector('input[aria-label="Hozirgi hisob summasi"]')`, '250 000');
  await shot('21-yangi-taminotchi-hisobi.png');
  await browser.evaluate(`${byLabel('Nomi *')}.form.requestSubmit()`);
  await wait(`!document.querySelector('dialog[open]')`);
  const opened = (await requests('POST', '/corrections/$')).at(-1);
  assert.deepEqual([opened.body.kind, opened.body.amount, opened.body.currency], ['opening', '-250000.00', 'UZS']);
  // The three totals filter the list and keep the choice in the address.
  const total = label => browser.evaluate(`[...document.querySelectorAll('[data-testid="supplier-summary"] button')].find(node => node.textContent.includes(${JSON.stringify(label)})).click()`);
  await total('Ta’minotchilarda haqqimiz');
  await wait(`location.search === '?hisob=advance' && ${supplierNames} === 'Haqdor Savdo'`);
  assert.equal(await text('[data-testid="supplier-balance"]'), '250 000 UZS haqqimiz');
  await browser.evaluate(`document.querySelector('button[aria-label="Haqdor Savdo: to‘lash"]').click()`);
  await wait(`document.querySelector('[data-testid="supplier-payment-form"] [role="radio"][aria-checked="true"]')?.textContent === 'Ta’minotchi pul qaytardi'`);
  await click('[data-testid="supplier-payment-form"] button', 'Hammasi:');
  await wait(`document.querySelector('[data-testid="supplier-payment-form"] input[aria-label="Summa"]')?.value === '250000.00'`);
  await shot('22-pul-qaytardi.png');
  await browser.evaluate(`document.querySelector('dialog[open] button[aria-label="Yopish"]').click()`);
  await wait(`!document.querySelector('dialog[open]')`);
  await total('Muddati o‘tgan qarzimiz');
  await wait(`location.search === '?hisob=overdue' && ${supplierNames}.startsWith('Asl Ta’minot MCHJ')`);
  await total('Muddati o‘tgan qarzimiz');
  await wait(`location.search === '' && ${supplierNames}.split(',').length > 2`);
  await shot('23-taminotchilar.png');
  await shot('24-taminotchilar-telefon.png', 390);
  await total('Ta’minotchilarga qarzimiz');
  await wait(`location.search === '?hisob=owed' && ${supplierNames}.startsWith('Asl Ta’minot MCHJ')`);

  // The owner's Excel of all suppliers: the list's filters, and the days picked for the turnover.
  await click('button', 'Excel: hisob-kitob');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="supplier-balances-export"]'))`);
  await click('dialog[open] [data-testid="date-range-filter"] button', 'O‘tgan oy');
  await shot('20-taminotchilar-hisob-kitobi-excel.png');
  await click('dialog[open] button', 'Excelga yuklash');
  await wait(`documentsQA.requests.some(row => row.path === '/api/v1/inventory/supplier-directory/export/')`);
  const lastMonth = presetRange('last_month', shopDayKey());
  const [balancesFile] = await requests('GET', '^/api/v1/inventory/supplier-directory/export/');
  // The list shows all cards that we owe money to at this point, and the file asks for the same.
  assert.equal(balancesFile.query, `?active=all&balance=owed&date_from=${lastMonth.dateFrom}&date_to=${lastMonth.dateTo}`);
  await browser.evaluate(`document.querySelector('dialog[open] button[aria-label="Yopish"]').click()`);
  await wait(`!document.querySelector('dialog[open]')`);

  // A clerk: no prices, no suppliers, and a re-save keeps the price saved before.
  await browser.evaluate(`sessionStorage.setItem('documentsQA.clerk', '1')`);
  await browser.call('Page.navigate', { url: `${base}/inventory/documents` });
  await wait(`document.querySelectorAll('[data-testid="warehouse-documents"] tbody tr strong').length === 3`, 750);
  const listHeaders = await headers();
  assert.ok(!listHeaders.includes('Summa') && !listHeaders.includes('Ta’minotchi') && !listHeaders.includes('Nasiya / naqd'), `Clerk list headers: ${listHeaders}`);
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/5` });
  await wait(`document.querySelector('[data-testid="document-editor"] h2')?.textContent.trim() === 'Kirim KR-00002'`, 750);
  const editorHeaders = await headers();
  assert.ok(!editorHeaders.includes('Asl narx') && !editorHeaders.includes('Summa'), `Clerk editor headers: ${editorHeaders}`);
  // The owner's new price is shown but cannot be changed without “Mahsulotni tahrirlash”.
  assert.ok(editorHeaders.includes('Sotuv narxi'), `Clerk editor headers: ${editorHeaders}`);
  assert.equal(await browser.evaluate(`Boolean(${lineInput('Qoralama mahsuloti', 'yangi sotuv narxi')})`), false);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="intake-price-tools"]'))`), false);
  assert.match(await text('[data-testid="document-lines"] tbody'), /10 000 UZS → 11 000 UZS.*yangi narx/);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="document-editor"]').textContent.includes('Ta’minotchi')`), false);
  await setValue(lineInput('Qoralama mahsuloti', 'miqdor'), '4');
  await click('button', 'Qoralamani saqlash');
  await wait(`documentsQA.requests.some(row => row.method === 'PATCH')`);
  const [resaved] = await requests('PATCH', '^/api/v1/inventory/documents/5/$');
  assert.deepEqual(resaved.body.lines, [{ product_variant_id: 51, quantity: '4', note: '', id: 100 + 2, batch_code: '', expires_on: null }]);
  assert.equal(await browser.evaluate(`documentsQA.docs.get(5).lines[0].cost_price`), '5000.00', 'The hidden price survives');
  assert.equal(await browser.evaluate(`documentsQA.docs.get(5).lines[0].new_price_recommended`), '11000.00', 'The owner’s new price survives');
  assert.deepEqual(await requests('GET', 'supplier-directory|/inventory/stock/'), [], 'A clerk never asks for suppliers or prices');
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/new/write_off` });
  await wait(`document.querySelector('[role="alert"]')?.textContent.includes('“Hisobdan chiqarish dalolatnomasi” yaratish uchun ruxsat kerak')`, 750);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector(${js(SEARCH)}))`), false, 'No editor for a kind the clerk may not create');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('warehouse documents: list, scanning, quick-add, save, complete, pay, cancel, supplier balances, statement, correction and the clerk view work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
