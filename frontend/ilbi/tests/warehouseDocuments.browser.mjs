// Warehouse documents in a real browser against a synthetic API: the list and its kind
// filter, scanning into a draft (repeat scans, overlapping scans, unknown codes, a choice
// by name), the supplier quick-add, saving without a reload, the whole-piece check,
// completing with one idempotency key, cancelling a draft, the supplier directory, and a
// clerk who sees neither purchase prices nor suppliers and cannot wipe a saved price by re-saving.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDocumentsFixture } from './browser/documentsFixture.js';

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

  // The list asks for one page and filters by kind on the server.
  await browser.call('Page.navigate', { url: `${base}/inventory/documents` });
  await wait(`${NUMBERS} === 'KR-00002,HC-00001,KR-00001'`, 750);
  const rowText = await browser.evaluate(`[...document.querySelectorAll('[data-testid="warehouse-documents"] tbody tr')].map(row => row.textContent.replace(/\\u00a0/g, ' '))`);
  assert.match(rowText[2], /Asl Ta’minot MCHJ.*F-12.*1 500 000 UZS/, 'A completed intake shows its supplier, invoice and sum');
  assert.match(rowText[1], /Qoralama.*37 500 UZS/, 'A write-off draft is valued at the last purchase price');
  await click('[role="tab"]', 'Hisobdan chiqarish');
  await wait(`${NUMBERS} === 'HC-00001'`);
  const listQueries = (await requests('GET', '^/api/v1/inventory/documents/\\?')).map(row => row.query).filter((query, index, all) => query !== all[index - 1]);
  assert.deepEqual(listQueries, ['?kind=all&status=all&page=1&page_size=20', '?kind=write_off&status=all&page=1&page_size=20']);

  // A new intake: the cursor starts in the search box and stays there after each scan.
  await click('button', 'Yangi kirim');
  await wait(`document.querySelector('[data-testid="document-editor"] h2')?.textContent.trim() === 'Kirim (yangi)'`);
  await wait(`document.activeElement?.dataset.testid === 'document-variant-search'`);
  await scan('00051');
  await wait(`document.querySelectorAll('[data-testid="document-lines"] tbody input[aria-label$=": miqdor"]').length === 1 && ${lineInput('Qoralama mahsuloti', 'kirim narxi')}.value === '5000'`);
  assert.equal(await browser.evaluate(`document.activeElement?.dataset.testid`), 'document-variant-search', 'A scanner can send the next code at once');
  await scan('00051');
  await wait(`${lineInput('Qoralama mahsuloti', 'miqdor')}.value === '2'`);

  // Two scans whose lookups overlap on a slow line: both land, and the second code is not erased.
  await browser.evaluate('documentsQA.lookupDelay = 250');
  await scan('00052');
  await scan('00051');
  await wait(`document.querySelectorAll('[data-testid="document-lines"] tbody input[aria-label$=": miqdor"]').length === 2 && ${lineInput('Qoralama mahsuloti', 'miqdor')}.value === '3'`);
  assert.deepEqual(await quantities(), ['Qoralama mahsuloti / 3', 'Guruch / 1']);
  await wait(`${lineInput('Lazer', 'kirim narxi')}.value === '15000'`);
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
  assert.equal(await browser.evaluate(`${lineInput('Devzira', 'kirim narxi')}.value`), '', 'No earlier purchase, no price');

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
  await setValue(lineInput('Devzira', 'miqdor'), '0,75');
  await setValue(lineInput('Devzira', 'kirim narxi'), '20 000');
  assert.equal(await text('[data-testid="document-cost-total"]'), '45 000 UZS');
  await click('button', 'Qoralamani saqlash');
  await wait(`location.pathname === '/inventory/documents/6' && document.querySelector('[data-testid="document-editor"] h2').textContent.trim() === 'Kirim KR-00003'`);
  const [created] = await requests('POST', '^/api/v1/inventory/documents/$');
  assert.match(created.body.idempotency_key, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ ...created.body, idempotency_key: 'uuid' }, {
    kind: 'intake', idempotency_key: 'uuid', supplier_id: 4, invoice_number: 'F-77', invoice_date: null, note: '',
    lines: [
      { product_variant_id: 51, quantity: '3', note: '', cost_price: '5000', batch_code: '', expires_on: null },
      { product_variant_id: 52, quantity: '1', note: '', cost_price: '15000', batch_code: '', expires_on: null },
      { product_variant_id: 53, quantity: '0.75', note: '', cost_price: '20000', batch_code: '', expires_on: null },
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
  assert.equal(await text('[data-testid="document-header"]'), 'Ta’minotchiYangi Ta’minot · STIR 123456789Faktura (nakladnoy)№ F-77IzohTekshirildi', 'A completed document reads as text, not as disabled inputs');
  const sheet = await text('#printable-warehouse-document');
  for (const part of ['KR-00003', 'Yangi Ta’minot', '123456789', 'F-77', 'Devzira', '45 000 UZS']) assert.ok(sheet.includes(part), `The A4 sheet shows ${part}`);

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

  // A clerk: no prices, no suppliers, and a re-save keeps the price saved before.
  await browser.evaluate(`sessionStorage.setItem('documentsQA.clerk', '1')`);
  await browser.call('Page.navigate', { url: `${base}/inventory/documents` });
  await wait(`document.querySelectorAll('[data-testid="warehouse-documents"] tbody tr strong').length === 3`, 750);
  const listHeaders = await headers();
  assert.ok(!listHeaders.includes('Summa') && !listHeaders.includes('Ta’minotchi'), `Clerk list headers: ${listHeaders}`);
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/5` });
  await wait(`document.querySelector('[data-testid="document-editor"] h2')?.textContent.trim() === 'Kirim KR-00002'`, 750);
  const editorHeaders = await headers();
  assert.ok(!editorHeaders.includes('Kirim narxi') && !editorHeaders.includes('Summa'), `Clerk editor headers: ${editorHeaders}`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="document-editor"]').textContent.includes('Ta’minotchi')`), false);
  await setValue(lineInput('Qoralama mahsuloti', 'miqdor'), '4');
  await click('button', 'Qoralamani saqlash');
  await wait(`documentsQA.requests.some(row => row.method === 'PATCH')`);
  const [resaved] = await requests('PATCH', '^/api/v1/inventory/documents/5/$');
  assert.deepEqual(resaved.body.lines, [{ product_variant_id: 51, quantity: '4', note: '', id: 100 + 2, batch_code: '', expires_on: null }]);
  assert.equal(await browser.evaluate(`documentsQA.docs.get(5).lines[0].cost_price`), '5000.00', 'The hidden price survives');
  assert.deepEqual(await requests('GET', 'supplier-directory|/inventory/stock/'), [], 'A clerk never asks for suppliers or prices');
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/new/write_off` });
  await wait(`document.querySelector('[role="alert"]')?.textContent.includes('“Hisobdan chiqarish dalolatnomasi” yaratish uchun ruxsat kerak')`, 750);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector(${js(SEARCH)}))`), false, 'No editor for a kind the clerk may not create');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('warehouse documents: list, scanning, quick-add, save, complete, cancel, supplier directory and the clerk view work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
