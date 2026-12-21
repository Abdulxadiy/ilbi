// Stocktakes ("inventarizatsiya") in a real browser against a synthetic API: the document
// list opens a stocktake on its own page; a category stocktake covers its subcategories and
// is cancelled; the main count takes scans (each adds one, a lost answer is sent again with
// the same key and counted once), typed counts, the uncounted list, zero for what nobody
// found and an Excel file that is refused whole when a row is wrong; a sale after counting
// is flagged and kept; the A4 act and Excel; completion by the background worker; old
// addresses redirect; and a cashier counts blind, removes only their own lines, and never
// sees the system's quantities. Set STOCKTAKE_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installStocktakeFixture } from './browser/stocktakeFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const SEARCH = '[data-testid="document-variant-search"]';
const LINES = '[data-testid="stocktake-lines"] tbody tr[data-line]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const shots = process.env.STOCKTAKE_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installStocktakeFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.stocktakeQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(`${plain(`document.querySelector(${js(selector)})?.textContent`)}.trim()`);
  const setValue = (expression, value) => browser.evaluate(`(() => {
    const input = ${expression};
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const key = (expression, name) => browser.evaluate(`${expression}.dispatchEvent(new KeyboardEvent('keydown', { key: ${js(name)}, bubbles: true }))`);
  const byLabel = label => `[...document.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent === ${js(label)}).querySelector('input, textarea')`;
  const scan = async code => { await setValue(`document.querySelector(${js(SEARCH)})`, code); await key(`document.querySelector(${js(SEARCH)})`, 'Enter'); };
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  // A closed dialog keeps its buttons in the page; they are never the target.
  const click = (selector, label) => browser.evaluate(`${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)})).at(-1).click()`);
  const clickExact = (selector, label) => browser.evaluate(`${live(selector)}.find(node => node.textContent.trim() === ${js(label)}).click()`);
  const hasButton = label => browser.evaluate(`${live('button')}.some(node => node.textContent.trim() === ${js(label)})`);
  const requests = (method, pattern) => browser.evaluate(`stocktakeQA.requests.filter(row => row.method === ${js(method)} && new RegExp(${js(pattern)}).test(row.path + row.query))`);
  const headers = selector => browser.evaluate(`[...document.querySelectorAll(${js(selector + ' thead th')})].map(node => node.textContent.trim()).filter(Boolean)`);
  const toasts = () => browser.evaluate(plain(`document.querySelector('.toast-container')?.textContent`));
  const choose = (selectExpression, value) => browser.evaluate(`(() => {
    const select = ${selectExpression};
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${js(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const selectWith = optionValue => `[...document.querySelectorAll('select')].filter(node => !node.closest('dialog:not([open])')).find(node => [...node.options].some(option => option.value === ${js(optionValue)}))`;
  const lines = () => browser.evaluate(`[...document.querySelectorAll(${js(LINES)})].map(row => row.textContent.replace(/[\\u00a0\\u202f]/g, ' '))`);
  const row = name => `[...document.querySelectorAll(${js(LINES)})].find(row => row.querySelector('strong')?.textContent === ${js(name)})`;
  const countInput = name => `${row(name)}.querySelector('input[aria-label$=": sanalgan"]')`;
  const heading = () => text('[data-testid="stocktake-editor"] h2');
  const back = () => browser.evaluate(`document.querySelector('button[aria-label="Inventarizatsiyalar ro‘yxatiga qaytish"]').click()`);
  // Evidence pictures: toasts hidden, and a taller window when the whole page should show.
  const screenshot = async (name, height = 900) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    if (height !== 900) { await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height, deviceScaleFactor: 1, mobile: false }); await delay(250); }
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const uploadFile = (name, content) => browser.evaluate(`(() => {
    const input = document.querySelector('[data-testid="stocktake-import"] input[type="file"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${js(content)}], ${js(name)}, { type: 'text/csv' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  // The print frame's own print() is replaced, so the sheet is read instead of sent to a printer.
  const catchPrint = () => browser.evaluate(`(() => {
    window.__printed = null;
    const observer = new MutationObserver(() => {
      const frame = document.getElementById('ilbi-invoice-a4-iframe');
      if (!frame) return;
      observer.disconnect();
      frame.contentWindow.print = () => {
        window.__printed = { text: frame.contentDocument.body.innerText, html: frame.contentDocument.documentElement.outerHTML };
      };
    });
    observer.observe(document.body, { childList: true });
  })()`);

  // The document list shows stocktakes too, and opens them on their own page.
  const NUMBERS = `[...document.querySelectorAll('[data-testid="warehouse-documents"] tbody tr strong')].map(node => node.textContent).join(',')`;
  await browser.call('Page.navigate', { url: `${base}/inventory/documents` });
  await wait(`${NUMBERS} === 'IN-00001'`, 750);
  assert.match(await text('[data-testid="warehouse-documents"] tbody tr'), /IN-00001Inventarizatsiya.*Yakunlangan.*-18 000 UZS/);
  assert.ok(await browser.evaluate(`[...document.querySelectorAll('[role="tab"]')].some(node => node.textContent === 'Inventarizatsiya')`));
  assert.ok(await browser.evaluate(`${live('button')}.some(node => node.textContent.includes('Yangi inventarizatsiya'))`));
  await browser.evaluate(`document.querySelector('[data-testid="warehouse-documents"] tbody tr').click()`);
  await wait(`location.pathname === '/inventory/stocktakes/1'`);
  await wait(`(document.querySelector('[data-testid="stocktake-editor"] h2')?.textContent || '').trim() === 'Inventarizatsiya IN-00001'`);
  await wait(`document.querySelectorAll(${js(LINES)}).length === 2`);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="stocktake-scan"]'))`), false, 'A finished stocktake takes no counts');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="stocktake-lines"] input').length`), 0);
  assert.match(await text('[data-testid="stocktake-shortage"]'), /^Kamomad1.*18 000 UZS$/);
  assert.match((await lines()).find(line => line.includes('Sut')), /Sut \/ 1 l.*10.*8.*-2.*-18 000 UZS/);

  // The stocktakes page: nothing open yet, and the history.
  await back();
  await wait(`location.pathname === '/inventory/stocktakes' && (document.querySelector('[data-testid="open-stocktakes"]')?.textContent || '').includes('Ochiq inventarizatsiya yo‘q')`);
  await wait(`document.querySelectorAll('[data-testid="stocktake-history"] tbody tr').length === 1`);
  assert.match(await text('[data-testid="stocktake-history"] tbody tr'), /IN-00001Yakunlangan.*Barcha tovarlar.*2.*-18 000 UZS.*Sessiya Sinov/);
  assert.deepEqual((await requests('GET', '^/api/v1/inventory/documents/\\?')).map(item => item.query).at(-1), '?kind=stocktake&status=completed&page=1&page_size=20');

  // A category stocktake covers its subcategories; it is cancelled with a reason.
  await click('button', 'Yangi inventarizatsiya');
  await wait(`Boolean(document.querySelector('[data-testid="stocktake-new"]'))`);
  assert.ok(await browser.evaluate(`Boolean(document.querySelector('input[name="stocktake-scope"][value="supplier"]'))`), 'The owner may count one supplier’s goods');
  await browser.evaluate(`document.querySelector('input[name="stocktake-scope"][value="category"]').click()`);
  await wait(`Boolean(${selectWith('3')})`);
  const categoryLabels = await browser.evaluate(`[...${selectWith('3')}.options].map(option => option.textContent.replace(/\\u00a0/g, ' '))`);
  assert.deepEqual(categoryLabels, ['Kategoriyani tanlang', 'Oziq-ovqat', 'Sut mahsulotlari', '  └ Qatiq va ayron']);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-testid="stocktake-new"] button[type="submit"]')].at(-1).disabled`), true, 'A category must be chosen');
  await choose(selectWith('3'), '1');
  await setValue(byLabel('Izoh (komissiya, sabab)'), 'Sut bo‘limi');
  await click('button', 'Inventarizatsiyani ochish');
  await wait(`location.pathname === '/inventory/stocktakes/2'`);
  await wait(`(document.querySelector('[data-testid="stocktake-editor"] h2')?.textContent || '').trim() === 'Inventarizatsiya IN-00002'`);
  assert.deepEqual((await requests('POST', '^/api/v1/inventory/documents/$'))[0].body, { kind: 'stocktake', note: 'Sut bo‘limi', scope_category_id: 1 });
  assert.match(await text('[data-testid="stocktake-meta"]'), /^Kategoriya: Sut mahsulotlari · Tuzdi: Sessiya Sinov/);
  await wait(`document.activeElement?.dataset.testid === 'document-variant-search'`);
  await click('button', 'Sanalmaganlar');
  await wait(`document.querySelectorAll('[data-testid="stocktake-uncounted"] tbody tr').length === 2`);
  const scoped = await browser.evaluate(`[...document.querySelectorAll('[data-testid="stocktake-uncounted"] tbody tr strong')].map(node => node.textContent)`);
  assert.deepEqual(scoped, ['Sut', 'Qatiq'], 'The subcategory is covered; other categories are not');
  await clickExact('dialog[open] button', 'Yopish');
  await wait(`!document.querySelector('[data-testid="stocktake-uncounted"]')`);
  await click('button', 'Bekor qilish');
  await wait(`Boolean(${byLabel('Sabab (ixtiyoriy)')})`);
  await setValue(byLabel('Sabab (ixtiyoriy)'), 'Qism xato tanlandi');
  await click('.btn-danger', 'Bekor qilish');
  await wait(`(document.querySelector('[data-testid="stocktake-editor"] [role="status"]')?.textContent || '').includes('Qism xato tanlandi')`);
  assert.deepEqual((await requests('POST', '/2/cancel/$')).map(item => item.body), [{ reason: 'Qism xato tanlandi' }]);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="stocktake-scan"]'))`), false);

  // The main count: the whole shop.
  await back();
  await wait(`(document.querySelector('[data-testid="open-stocktakes"]')?.textContent || '').includes('Ochiq inventarizatsiya yo‘q')`);
  await click('button', 'Yangi inventarizatsiya');
  await wait(`Boolean(document.querySelector('[data-testid="stocktake-new"]'))`);
  await setValue(byLabel('Izoh (komissiya, sabab)'), 'Oylik inventarizatsiya');
  await click('button', 'Inventarizatsiyani ochish');
  await wait(`location.pathname === '/inventory/stocktakes/3'`);
  await wait(`(document.querySelector('[data-testid="stocktake-editor"] h2')?.textContent || '').trim() === 'Inventarizatsiya IN-00003'`);
  assert.deepEqual((await requests('POST', '^/api/v1/inventory/documents/$'))[1].body, { kind: 'stocktake', note: 'Oylik inventarizatsiya' });
  assert.match(await text('[data-testid="stocktake-lines"] tbody'), /Hali hech narsa sanalmagan/);

  // Three scans add three; each is its own operation.
  await wait(`document.activeElement?.dataset.testid === 'document-variant-search'`);
  for (let i = 0; i < 3; i++) { await scan('00061'); await delay(60); }
  await wait(`${countInput('Sut')}?.value === '3'`);
  const scans = await requests('POST', '/3/counts/$');
  assert.equal(scans.length, 3);
  assert.deepEqual(scans.map(item => ({ ...item.body, idempotency_key: 'uuid' })), Array(3).fill({ product_variant_id: 61, quantity: '1', mode: 'add', idempotency_key: 'uuid' }));
  assert.ok(scans.every(item => UUID.test(item.body.idempotency_key)) && new Set(scans.map(item => item.body.idempotency_key)).size === 3);
  assert.match(await text('[data-testid="stocktake-last"]'), /Oxirgi: Sut \/ 1 l — 3 dona sanaldi/);

  // The answer to a scan is lost: it is sent again with the same key and counted once.
  await browser.evaluate('stocktakeQA.dropNextCount = true');
  await scan('00061');
  await wait(`${countInput('Sut')}?.value === '4'`);
  await delay(300);
  const resent = (await requests('POST', '/3/counts/$')).slice(3);
  assert.equal(resent.length, 2);
  assert.equal(resent[0].body.idempotency_key, resent[1].body.idempotency_key);
  assert.equal(await browser.evaluate(`stocktakeQA.docs.get(3).lines[0].quantity`), '4.000', 'Not counted twice');

  // The owner sees the system's quantity in the search results.
  await setValue(`document.querySelector(${js(SEARCH)})`, 'Guruch');
  await wait(`document.querySelectorAll('#document-variant-results [role="option"]').length === 1`);
  assert.match(await text('#document-variant-results'), /Guruch \/ Lazer.*12\.500 kg/);
  await setValue(`document.querySelector(${js(SEARCH)})`, '');
  await key(`document.querySelector(${js(SEARCH)})`, 'Escape');

  // A typed count replaces; half a piece is refused before anything is sent.
  await setValue(countInput('Sut'), '2,5');
  await key(countInput('Sut'), 'Enter');
  await wait(`/butun bo‘lishi kerak/.test(document.querySelector('.toast-container')?.textContent || '')`);
  assert.equal((await requests('POST', '/3/counts/$')).length, 5);
  await key(countInput('Sut'), 'Escape');
  await wait(`${countInput('Sut')}.value === '4'`);
  await setValue(countInput('Sut'), '8');
  await key(countInput('Sut'), 'Enter');
  await wait(`${row('Sut')}?.querySelector('[data-testid="stocktake-difference"]')?.textContent.startsWith('-2')`);
  assert.deepEqual({ ...(await requests('POST', '/3/counts/$')).at(-1).body, idempotency_key: 'uuid' }, { product_variant_id: 61, quantity: '8', mode: 'set', idempotency_key: 'uuid' });

  // The uncounted list: one found product is written there, zero for the rest.
  await click('button', 'Sanalmaganlar');
  await wait(`document.querySelectorAll('[data-testid="stocktake-uncounted"] tbody tr').length === 4`);
  assert.deepEqual(await headers('[data-testid="stocktake-uncounted"]'), ['Tovar', 'Tizimda', 'Sanalgan']);
  const uncountedRows = await browser.evaluate(`[...document.querySelectorAll('[data-testid="stocktake-uncounted"] tbody tr')].map(row => row.textContent.replace(/\\u00a0/g, ' '))`);
  assert.match(uncountedRows[1], /Guruch \/ Lazer.*12,5 kg/);
  assert.match(uncountedRows[3], /Eski choy.*arxivda.*1 dona/, 'An archived product still held is listed');
  await screenshot('13-inventarizatsiya-sanalmaganlar.png');
  await setValue(`document.querySelector('[data-testid="stocktake-uncounted"] input[aria-label="Qatiq: sanalgan"]')`, '5');
  await clickExact('[data-testid="stocktake-uncounted"] button', 'Yozish');
  await wait(`document.querySelectorAll('[data-testid="stocktake-uncounted"] tbody tr').length === 3`);
  assert.match(await toasts(), /Qatiq: 5 dona yozildi/);
  await clickExact('dialog[open] button', 'Hammasini 0 deb yozish');
  await wait(`Boolean([...document.querySelectorAll('dialog[open]')].find(node => node.textContent.includes('3 ta tovar topilmadi deb yoziladi')))`);
  await clickExact('dialog[open] button', '0 deb yozish');
  await wait(`!document.querySelector('[data-testid="stocktake-uncounted"]') && document.querySelectorAll(${js(LINES)}).length === 5`);
  assert.match(await toasts(), /3 ta sanalmagan tovar 0 deb yozildi/);
  assert.equal((await requests('POST', '/3/uncounted/zero/$')).length, 1);

  // An Excel/CSV file with a bad row writes nothing; a good one replaces the count.
  await click('button', 'Fayldan yuklash');
  await wait(`Boolean(document.querySelector('[data-testid="stocktake-import"]'))`);
  await uploadFile('xato.csv', 'Shtrix-kod,Sanalgan\n00062,6\n999,2\n');
  await click('[data-testid="stocktake-import"] button[type="submit"]', 'Yuklash');
  await wait(`(document.querySelector('[data-testid="stocktake-import"] [role="alert"]')?.textContent || '').includes('3-qator: Shtrix-kod topilmadi: 999')`);
  assert.match(await text('[data-testid="stocktake-import"] [role="alert"]'), /^Faylda 1 ta xato bor; hech narsa yozilmadi\./);
  assert.equal(await browser.evaluate(`${countInput('Qatiq')}.value`), '5', 'A refused file changes nothing');
  await uploadFile('sanoq.csv', 'Shtrix-kod,Sanalgan\n00062,6\n');
  await click('[data-testid="stocktake-import"] button[type="submit"]', 'Yuklash');
  await wait(`!document.querySelector('[data-testid="stocktake-import"]') && ${countInput('Qatiq')}?.value === '6'`);
  assert.match(await toasts(), /Fayldan yozildi: 1 ta tovarning soni yangilandi\./);
  assert.deepEqual((await requests('POST', '/3/import/$')).map(item => item.form), [{ file: 'xato.csv', mode: 'set' }, { file: 'sanoq.csv', mode: 'set' }]);

  // A sale after counting: the line is flagged, and its difference still uses the count-time stock.
  await browser.evaluate('stocktakeQA.sell(61, 1)');
  await browser.evaluate(`document.querySelector('button[aria-label="Yangilash"]').click()`);
  await wait(`(${row('Sut')}?.textContent || '').includes('o‘zgargan') && Boolean(document.querySelector('[data-testid="stocktake-changed"]'))`);
  assert.match(await browser.evaluate(`${row('Sut')}.querySelector('[data-testid="stocktake-difference"] span').title`), /qoldiq 9 bo‘ldi/);
  await browser.evaluate(`document.querySelector('[data-testid="stocktake-changed"]').click()`);
  await wait(`document.querySelectorAll(${js(LINES)}).length === 1`);
  assert.ok((await requests('GET', '/3/counts/\\?')).some(item => item.query.includes('difference=changed')));
  await choose(selectWith('changed'), 'all');
  await wait(`document.querySelectorAll(${js(LINES)}).length === 5`);
  assert.match(await text('[data-testid="stocktake-shortage"]'), /^Kamomad4.*220 500 UZS$/);
  assert.match(await text('[data-testid="stocktake-surplus"]'), /^Ortiqcha1.*12 000 UZS$/);
  assert.match(await text('[data-testid="stocktake-summary"]'), /Natija \(asl narxda\)-208 500 UZSortiqcha − kamomad/);
  assert.match(await text('[data-testid="stocktake-summary"]'), /1 ta tovarning asl narxi noma’lum, summaga kirmadi\./);
  assert.match((await lines()).find(line => line.includes('Shakar')), /Shakar.*Sanalmagan, 0 deb yozildi3-3—kg/, 'Zero written, no purchase price, no cost value');
  assert.equal(await browser.evaluate(`${countInput('Shakar')}.value`), '0');
  await screenshot('12-inventarizatsiya-sanash.png', 1320);

  // The A4 act lists every counted product, marked as a draft; Excel comes from the server.
  await catchPrint();
  await click('button', 'Dalolatnoma (A4)');
  await wait('Boolean(window.__printed)');
  const draftAct = (await browser.evaluate('window.__printed.text')).replace(/ /g, ' ');
  for (const part of ['Inventarizatsiya dalolatnomasi № IN-00003', 'QORALAMA', 'Qism: Barcha tovarlar', 'Sut / 1 l', 'Eski choy', 'Kamomad: 4 ta tovar, 220 500 UZS', 'Komissiya raisi', 'Moddiy javobgar shaxs']) {
    assert.ok(draftAct.includes(part), `The act shows ${part}`);
  }
  assert.ok((await requests('GET', '/3/counts/\\?')).some(item => item.query === '?page=1&page_size=5000&ordering=name'));
  await wait(`!document.getElementById('printable-stocktake')`);
  await click('button', 'Excel');
  await wait(`stocktakeQA.downloads.includes('export')`);

  // The list shows the open count; a counter joins it from here.
  await back();
  await wait(`document.querySelectorAll('[data-testid="open-stocktake"]').length === 1`);
  assert.match(await text('[data-testid="open-stocktake"]'), /IN-00003Qoralama.*Barcha tovarlar.*5 ta tovar sanaldi.*Oylik inventarizatsiya/);
  await screenshot('11-inventarizatsiya-royxati.png');
  await browser.evaluate(`document.querySelector('[data-testid="open-stocktake"]').click()`);
  await wait(`document.querySelectorAll(${js(LINES)}).length === 5`);

  // More corrections than the server writes at once: the background worker completes it.
  await browser.evaluate('stocktakeQA.syncLimit = 2');
  await click('button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  const question = await browser.evaluate(plain(`document.querySelector('dialog[open]').textContent`));
  assert.ok(question.includes('5 ta tovar sanaldi: 4 ta kamomad, 1 ta ortiqcha.'), question);
  assert.ok(question.includes('1 ta tovarning qoldig‘i sanalgandan keyin o‘zgargan'), question);
  await clickExact('dialog[open] button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('[data-testid="stocktake-pending"]'))`);
  assert.match(await toasts(), /Yakunlash fonda davom etmoqda/);
  assert.equal(await hasButton('Yakunlash'), false);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="stocktake-scan"]'))`), false, 'Nobody counts while it completes');
  const [completion] = await requests('POST', '/3/complete/$');
  assert.match(completion.body.idempotency_key, UUID);
  await browser.evaluate('stocktakeQA.finishWorker(3)');
  await wait(`!document.querySelector('[data-testid="stocktake-pending"]') && (document.querySelector('[data-testid="stocktake-editor"]')?.textContent || '').includes('Yakunlangan')`, 150);
  assert.deepEqual(await browser.evaluate('stocktakeQA.stock'), { 61: 7, 62: 6, 63: 0, 64: 0, 65: 0 }, 'The sale after counting is kept: 8 counted, 1 sold, 7 left');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="stocktake-lines"] input').length`), 0);
  assert.match(await text('[data-testid="stocktake-meta"]'), /Yakunladi: Sessiya Sinov/);
  await screenshot('14-inventarizatsiya-yakunlangan.png', 1260);
  await catchPrint();
  await click('button', 'Dalolatnoma (A4)');
  await wait('Boolean(window.__printed)');
  const act = await browser.evaluate('window.__printed');
  assert.ok(!act.text.includes('QORALAMA') && act.text.includes('Natija (ortiqcha − kamomad)'));

  if (shots) {
    // The act as printed, on its own.
    const { frameTree } = await browser.call('Page.getFrameTree');
    await browser.call('Page.setDocumentContent', { frameId: frameTree.frame.id, html: act.html });
    await delay(200);
    await screenshot('15-inventarizatsiya-dalolatnomasi.png');
  }

  // Old addresses lead to the stocktake page.
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/new/stocktake` });
  await wait(`location.pathname === '/inventory/stocktakes/new' && Boolean(document.querySelector('[data-testid="stocktake-new"]'))`, 750);
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/1` });
  await wait(`location.pathname === '/inventory/stocktakes/1' && (document.querySelector('[data-testid="stocktake-editor"] h2')?.textContent || '').trim() === 'Inventarizatsiya IN-00001'`, 750);

  // A cashier counts blind: no system quantities, no money, no completing, only their own lines.
  await browser.evaluate(`sessionStorage.setItem('stocktakeQA.role', 'counter')`);
  await browser.call('Page.navigate', { url: `${base}/inventory/stocktakes` });
  await wait(`document.querySelectorAll('[data-testid="open-stocktake"]').length === 1`, 750);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="stocktake-history"]'))`), false);
  assert.equal(await browser.evaluate(`${live('button')}.some(node => node.textContent.includes('Yangi inventarizatsiya'))`), false);
  await browser.evaluate(`document.querySelector('[data-testid="open-stocktake"]').click()`);
  await wait(`location.pathname === '/inventory/stocktakes/2' && document.querySelectorAll(${js(LINES)}).length === 1`);
  assert.equal(await heading(), 'Inventarizatsiya IN-00002');
  assert.deepEqual(await headers('[data-testid="stocktake-lines"]'), ['№', 'Tovar', 'Sanalgan', 'Birlik', 'Sanadi']);
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="stocktake-summary"]'))`), false);
  assert.match(await text('[data-testid="stocktake-editor"]'), /Tizimdagi qoldiq sizga ko‘rsatilmaydi/);
  for (const label of ['Yakunlash', 'Bekor qilish', 'Excel', 'Fayldan yuklash', 'Dalolatnoma (A4)']) assert.equal(await hasButton(label), false, `No ${label} for a counter`);
  assert.equal(await hasButton('Sanash shabloni'), true);
  assert.equal(await browser.evaluate(`Boolean(${selectWith('shortage')})`), false, 'No filter by difference');
  await setValue(`document.querySelector(${js(SEARCH)})`, 'Guruch');
  await wait(`document.querySelectorAll('#document-variant-results [role="option"]').length === 1`);
  assert.doesNotMatch(await text('#document-variant-results'), /12[.,]5|kg/, 'The search hides the system quantity');
  await browser.evaluate(`document.querySelector('#document-variant-results [role="option"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await wait(`${countInput('Guruch')}?.value === '1'`);
  await scan('00063');
  await wait(`${countInput('Guruch')}?.value === '2'`);
  const counted = (await requests('POST', '/2/counts/$')).at(-1);
  assert.deepEqual({ ...counted.body, idempotency_key: 'uuid' }, { product_variant_id: 63, quantity: '1', mode: 'add', idempotency_key: 'uuid' });
  assert.match((await lines()).find(line => line.includes('Guruch')), /Guruch \/ Lazer.*kg.*Kassir Sanovchi/);
  await screenshot('16-inventarizatsiya-sanovchi.png');
  assert.equal(await browser.evaluate(`Boolean(${row('Sut')}.querySelector('button'))`), false, 'No remove button on someone else’s line');
  await browser.evaluate(`${row('Guruch')}.querySelector('button[aria-label="Guruch: sanoqdan olib tashlash"]').click()`);
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await clickExact('dialog[open] button', 'Olib tashlash');
  await wait(`document.querySelectorAll(${js(LINES)}).length === 1`);
  await click('button', 'Sanalmaganlar');
  await wait(`document.querySelectorAll('[data-testid="stocktake-uncounted"] tbody tr').length === 4`);
  assert.deepEqual(await headers('[data-testid="stocktake-uncounted"]'), ['Tovar', 'Sanalgan']);
  assert.equal(await hasButton('Hammasini 0 deb yozish'), false);
  await clickExact('dialog[open] button', 'Yopish');
  await click('button', 'Sanash shabloni');
  await wait(`stocktakeQA.downloads.includes('template')`);
  assert.deepEqual(await requests('GET', '^/api/v1/inventory/documents/2/$'), [], 'A counter never asks for the document with its figures');
  assert.deepEqual((await requests('GET', 'difference=')), []);

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('stocktakes: list, category scope, cancel, scans with a lost answer, typed counts, uncounted list, zeroing, file import, sale after counting, A4 act, Excel, background completion, redirects and the blind counter work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
