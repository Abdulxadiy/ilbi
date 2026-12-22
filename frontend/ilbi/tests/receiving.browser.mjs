// «Tovar qabul qilish» (/inventory/receiving) in a real browser against synthetic answers: the
// menu row and the list, a new delivery scanned and typed into the table (last purchase price,
// a repeated scan, Enter along the row), ustama and marja, the header's markup rules with
// rounding, ⚙ columns, «Yangi mahsulot» with two barcodes, a file import and a refused file,
// saving into stock with the supplier's payment, then a storekeeper without the Ulgurji 2 right
// and a clerk without purchase prices. Set RECEIVING_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDocumentsFixture } from './browser/documentsFixture.js';
import { installReceivingFixture } from './browser/receivingFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.RECEIVING_SHOTS;
const SEARCH = '[data-testid="document-variant-search"]';
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDocumentsFixture.toString()})()` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installReceivingFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n'
      + (await browser.evaluate('location.pathname + " | " + document.body.innerText.slice(0, 400)').catch(() => '')) + '\n'
      + JSON.stringify(await browser.evaluate('[...(window.documentsQA?.requests || []).slice(-5), ...(window.receivingQA?.requests || []).slice(-3)].map(row => row.method + " " + row.path)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ').replace(/\\s+/g, ' ').trim()`;
  const text = selector => browser.evaluate(plain(`document.querySelector(${js(selector)})?.textContent`));
  const setValue = (expression, value) => browser.evaluate(`(() => {
    const input = ${expression};
    if (!input) throw Error('Missing input');
    input.focus();
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const field = label => `[...document.querySelectorAll('input[aria-label]')].filter(node => !node.closest('dialog:not([open])')).find(node => node.getAttribute('aria-label') === ${js(label)})`;
  const type = (label, value) => setValue(field(label), value);
  const value = label => browser.evaluate(`${field(label)}?.value`);
  const key = (label, name) => browser.evaluate(`${field(label)}.dispatchEvent(new KeyboardEvent('keydown', { key: ${js(name)}, bubbles: true }))`);
  const scan = async code => {
    await setValue(`document.querySelector(${js(SEARCH)})`, code);
    await browser.evaluate(`document.querySelector(${js(SEARCH)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  };
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})]
      .filter(node => !node.closest('dialog:not([open])') && node.textContent.replace(/\\s+/g, ' ').trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const press = label => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll('button[aria-label]')].filter(node => !node.closest('dialog:not([open])')).find(node => node.getAttribute('aria-label') === ${js(label)});
    if (!node) throw Error('Missing button: ' + ${js(label)});
    node.click();
  })()`);
  const choose = (optionValue, newValue = optionValue) => browser.evaluate(`(() => {
    const select = [...document.querySelectorAll('select')].filter(node => !node.closest('dialog:not([open])')).find(node => [...node.options].some(option => option.value === ${js(optionValue)}));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${js(newValue)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const headers = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="receiving-lines"] thead th')].map(node => node.textContent.trim()).filter(Boolean)`);
  const rowText = name => browser.evaluate(plain(`[...([...document.querySelectorAll('[data-testid="receiving-lines"] tbody tr')].find(row => row.querySelector('td.name')?.textContent.includes(${js(name)}))?.querySelectorAll('td') || [])].map(cell => cell.textContent.trim()).filter(Boolean).join(' ')`));
  const rowCount = () => browser.evaluate(`document.querySelectorAll('[data-testid="receiving-lines"] tbody tr td.name').length`);
  const confirmDialog = async (button, pattern) => {
    await wait(`Boolean(document.querySelector('dialog[open] .dialog-content, dialog[open]'))`);
    if (pattern) assert.match(await text('dialog[open]'), pattern);
    await click('dialog[open] button', button);
  };
  const attach = (name, content) => browser.evaluate(`(() => {
    const input = document.querySelector('input[type="file"][aria-label="Qabul fayli"]');
    const files = new DataTransfer();
    files.items.add(new File([${js(content)}], ${js(name)}, { type: 'text/csv' }));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const screenshot = async (name, { width = 1440, height = 900, scroll = null, tableEnd = false } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(300);
    await browser.evaluate(scroll ? `document.querySelector(${js(scroll)})?.scrollIntoView({ block: 'start' })` : 'window.scrollTo(0, 0)');
    await browser.evaluate(`(node => node?.scrollTo(${tableEnd ? 'node.scrollWidth' : 0}, 0))(document.querySelector('.receiving-scroll'))`);
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };

  // 1. The menu row and the list of deliveries (intakes only).
  await browser.call('Page.navigate', { url: `${base}/inventory/receiving` });
  await wait(`document.querySelectorAll('[data-testid="receiving-list"] tbody tr strong').length === 2`);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('a[href="/inventory/receiving"]')].some(node => node.textContent.trim() === 'Tovar qabul qilish')`), true);
  const listed = await browser.evaluate(`[...document.querySelectorAll('[data-testid="receiving-list"] tbody tr')].map(row => row.textContent.replace(/[\\u00a0\\u202f]/g, ' '))`);
  assert.match(listed[0], /KR-00002Qoralama.*F-30.*Davom ettirish/);
  assert.match(listed[1], /KR-00001Yakunlangan.*Asl Ta’minot MCHJ.*1 500 000 UZS/);
  assert.equal(await browser.evaluate(`documentsQA.requests.filter(row => row.path === '/api/v1/inventory/documents/').at(-1).query.includes('kind=intake')`), true);
  console.log('PASS the menu row opens the list of deliveries');

  // 2. A new delivery: a scan brings the last purchase price, a second scan adds one more.
  await click('button', 'Yangi qabul');
  await wait(`Boolean(document.querySelector('[data-testid="receiving-sheet"]')) && document.activeElement === document.querySelector(${js(SEARCH)})`);
  assert.deepEqual(await headers(), ['Mahsulot nomi', 'Shtrix-kod', 'Qoldiq', 'Soni', 'O‘lchov birligi', 'Asl narx', 'Ulgurji 2', 'Ulgurji 1', 'Sotuv narxi', 'Ustama, %', 'Marja, %', 'Summa']);
  await scan('00051');
  await wait(`${field('Qoralama mahsuloti: asl narx')}?.value === '5 000'`);
  assert.match(await rowText('Qoralama mahsuloti'), /1\. Qoralama mahsuloti 00051 4,00/);
  assert.equal(await browser.evaluate(`${field('Qoralama mahsuloti: sotuv narxi')}.placeholder`), '10 000', 'the current price shows until a new one is typed');
  assert.equal(await value('Qoralama mahsuloti: ustama foizi'), '100');
  assert.match(await rowText('Qoralama mahsuloti'), /50 5 000,00$/, 'marja 50 %, summa 5 000');
  await scan('00051');
  await wait(`${field('Qoralama mahsuloti: soni')}?.value === '2'`);
  assert.equal(await rowCount(), 1);
  console.log('PASS a scan adds the product with its last purchase price, a second scan adds one more');

  // 3. Ustama typed → sale price; sale price typed → ustama and marja follow.
  await type('Qoralama mahsuloti: soni', '10');
  await type('Qoralama mahsuloti: ustama foizi', '50');
  await wait(`${field('Qoralama mahsuloti: sotuv narxi')}?.value === '7 500'`);
  assert.match(await rowText('Qoralama mahsuloti'), /33,33 50 000,00$/);
  await type('Qoralama mahsuloti: sotuv narxi', '25000');
  await browser.evaluate(`${field('Qoralama mahsuloti: ustama foizi')}.dispatchEvent(new FocusEvent('blur'))`);
  await wait(`${field('Qoralama mahsuloti: ustama foizi')}?.value === '400'`);
  assert.match(await rowText('Qoralama mahsuloti'), / 80 50 000,00$/);
  console.log('PASS ustama gives the sale price, the sale price gives ustama and marja');

  // 4. A product picked by name: the cursor goes to its quantity, Enter walks the row.
  await setValue(`document.querySelector(${js(SEARCH)})`, 'lazer');
  await wait(`document.querySelectorAll('#document-variant-results [role="option"]').length === 1`);
  await browser.evaluate(`document.querySelector('#document-variant-results [role="option"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await wait(`document.activeElement === ${field('Guruch / Lazer: soni')}`);
  await type('Guruch / Lazer: soni', '12.5');
  await key('Guruch / Lazer: soni', 'Enter');
  await wait(`document.activeElement === ${field('Guruch / Lazer: asl narx')}`);
  await wait(`${field('Guruch / Lazer: asl narx')}?.value === '15 000'`);
  console.log('PASS a product chosen by name takes the cursor to its quantity; Enter moves along the row');

  // 5. Header rules: Ulgurji 1 +10 %, sale +20 % rounded up to 1 000; a typed price stays.
  await type('Ustama ulgurji 1 foizi', '10');
  await type('Ustama sotuv foizi', '22');
  await choose('1000');
  await wait(`${field('Guruch / Lazer: sotuv narxi')}?.value === '19 000'`);
  assert.equal(await value('Guruch / Lazer: ulgurji 1'), '17 000');
  assert.equal(await value('Qoralama mahsuloti: sotuv narxi'), '25 000', 'a typed price is the person’s');
  assert.equal(await value('Qoralama mahsuloti: ulgurji 1'), '6 000');
  assert.equal(await value('Guruch / Lazer: ulgurji 2'), '', 'no Ulgurji 2 rule, the product keeps its own');
  const totals = await browser.evaluate(plain(`[...document.querySelectorAll('[data-testid="receiving-totals"] dt, [data-testid="receiving-totals"] dd')].map(node => node.textContent.trim()).join(' ')`));
  assert.match(totals, /Umumiy miqdori: 22,50 Qabul summasi: 237 500 UZS Sotuv summasi: 487 500 UZS/);
  assert.match(totals, /To‘lov: —/, 'without a supplier there is nothing to owe');
  assert.match(await text('[data-testid="supplier-terms"]'), /ta’minotchini tanlang/);
  await screenshot('01-qabul-jadvali.png');
  console.log('PASS header rules fill the untyped prices with rounding; totals add up');

  // 6. ⚙: columns on and off, kept for this person and shop.
  await press('Sozlamalar: ustunlar');
  await wait(`Boolean(document.querySelector('[data-testid="receiving-settings"]'))`);
  assert.match(await text('[data-testid="receiving-settings"]'), /Narx ustunlariUlgurji 2Ulgurji 1Ustama, %Marja, %Qo‘shimcha ustunlarSKUArtikulMXIK \(IKPU\) kodiQadoq soniPartiya kodiYaroqlilik muddatiIzoh/);
  await browser.evaluate(`document.querySelector('input[aria-label="Ustun: Izoh"]').click()`);
  await browser.evaluate(`document.querySelector('input[aria-label="Ustun: Partiya kodi"]').click()`);
  await screenshot('02-sozlamalar.png');
  await browser.evaluate(`document.querySelector('dialog[open] .dialog-header button').click()`);
  await wait(`!document.querySelector('dialog[open]')`);
  assert.deepEqual((await headers()).slice(-4), ['Marja, %', 'Partiya kodi', 'Izoh', 'Summa']);
  assert.equal(JSON.parse(await browser.evaluate(`localStorage.getItem('ilbi_qabul_ustunlari:41:7')`)).note, true);
  console.log('PASS ⚙ turns columns on and off and keeps the choice');

  // 7. «Yangi mahsulot»: two barcodes (one typed, one made by the shop), then it is in the table.
  await press('Yangi mahsulot');
  await wait(`Boolean(document.querySelector('[data-testid="receiving-new-product"]'))`);
  await type('Mahsulot nomi', 'Choynak 1 l');
  await choose('2');
  await type('Shtrix-kod', '4780000000101');
  await key('Shtrix-kod', 'Enter');
  await click('dialog[open] button', 'Ichki shtrix-kod yaratish');
  await wait(`document.querySelectorAll('ul[aria-label="Mahsulot shtrix-kodlari"] li').length === 2`);
  await screenshot('03-yangi-mahsulot.png');
  await click('dialog[open] button', 'Saqlash');
  await wait(`Boolean(${field('Choynak 1 l: soni')})`);
  const created = await browser.evaluate('receivingQA.created[0]');
  assert.deepEqual([created.name, created.category_id, created.unit, created.barcode, created.price_recommended], ['Choynak 1 l', 2, 'dona', '4780000000101', 0]);
  assert.deepEqual(await browser.evaluate(`receivingQA.requests.find(row => row.method === 'PATCH').body`), { extra_barcodes: ['2000000000017'] });
  await wait(`document.activeElement === ${field('Choynak 1 l: soni')}`);
  await type('Choynak 1 l: soni', '3');
  await type('Choynak 1 l: asl narx', '40000');
  await wait(`${field('Choynak 1 l: sotuv narxi')}?.value === '49 000'`);
  console.log('PASS a new product with two barcodes is made from the sheet and lands in it');

  // 8. A file: a refused one lists its rows and adds nothing; a good one adds its lines.
  await attach('xato.csv', 'Shtrix-kod;Soni;Asl narx;Ulgurji 2;Sotuv narxi\n99999;2;100;;\n');
  await wait(`Boolean(document.querySelector('[data-testid="receiving-file-problems"]'))`);
  assert.match(await text('[data-testid="receiving-file-problems"]'), /Faylda 1 ta xato bor\. Hech narsa qo‘shilmadi\..*2-qator: shtrix-kod 99999 bo‘yicha tovar topilmadi/);
  assert.equal(await rowCount(), 3);
  await attach('qabul.csv', 'Shtrix-kod;Soni;Asl narx;Ulgurji 2;Sotuv narxi\n00053;4;20000;24000;30000\n');
  await wait(`Boolean(${field('Guruch / Devzira: soni')})`);
  assert.equal(await value('Guruch / Devzira: soni'), '4');
  assert.equal(await value('Guruch / Devzira: ulgurji 2'), '24 000');
  assert.equal(await value('Guruch / Devzira: sotuv narxi'), '30 000');
  assert.equal(await value('Guruch / Devzira: ulgurji 1'), '22 000', 'the header rule fills what the file left empty');
  console.log('PASS a file import refuses a bad file whole and adds a good one');

  // 8b. ✎ on a row opens the same «Mahsulot» window and edits the product in place.
  await screenshot('10-qator-tugmalari.png', { tableEnd: true });
  await press('Choynak 1 l: tahrirlash');
  await wait(`document.querySelectorAll('ul[aria-label="Mahsulot shtrix-kodlari"] li').length === 2 && ${field('Mahsulot nomi')}?.value === 'Choynak 1 l'`);
  assert.match(await text('dialog[open]'), /Mahsulot.*Tovar kartasi/);
  await screenshot('09-mahsulot-tahrirlash.png');
  await type('Mahsulot nomi', 'Choynak 1,5 l');
  await press('4780000000101 shtrix-kodini olib tashlash');
  await click('dialog[open] button', 'Saqlash');
  await wait(`Boolean(${field('Choynak 1,5 l: soni')})`);
  const edits = await browser.evaluate(`receivingQA.requests.filter(row => row.method === 'PATCH').slice(-2).map(row => [row.path, row.body])`);
  assert.deepEqual(edits, [
    ['/api/v1/catalog/cards/60/', { extra_barcodes: [] }],
    ['/api/v1/catalog/products/60/', { variant_id: 60, name: 'Choynak 1,5 l', barcode: '2000000000017' }],
  ], 'an extra barcode leaves the extra list before it becomes the main one');
  assert.match(await rowText('Choynak 1,5 l'), /^3\. Choynak 1,5 l 2000000000017 /);
  assert.equal(await value('Choynak 1,5 l: soni'), '3', 'the row keeps what was typed');
  console.log('PASS ✎ edits the product (name, barcodes) in place from its row');

  // 9. Saving: into stock in one step with the new prices; then the supplier's payment.
  // The supplier is owed 1 500 000 already; the panel shows the balance before and after.
  await choose('3');
  const terms = value => browser.evaluate(`document.querySelector('[data-testid="supplier-terms"] [data-terms="${value}"]').click()`);
  const balance = () => text('[data-testid="supplier-terms-balance"]');
  await wait(`Boolean(document.querySelector('[data-testid="supplier-terms-balance"]'))`);
  assert.match(await balance(), /Hozir: ?qarzimiz 1 500 000 UZS ?Saqlangach: ?qarzimiz 1 937 500 UZS/);
  await screenshot('08-nasiyaga.png', { scroll: '.receiving-topbar' });
  await terms('paid');
  await wait(`document.querySelector('select[aria-label="Pul qayerdan to‘landi"]')?.value === 'cash'`);
  assert.match(await balance(), /Saqlangach: ?qarzimiz 1 500 000 UZS/);
  assert.equal(await browser.evaluate(`Boolean(${field('To‘lov muddati')})`), false, 'goods paid for have no due date');
  await screenshot('09-naqdga.png', { scroll: '.receiving-topbar' });
  await terms('partial');
  await click('[data-testid="receiving-save"]', 'Saqlash');
  await wait(`document.body.textContent.includes('Hozir to‘langan summani kiriting.')`);
  await type('Hozir to‘langan summa', '100000');
  await wait(`${plain(`document.querySelector('[data-testid="supplier-terms-balance"]')?.textContent`)}.includes('1 837 500 UZS')`);
  await screenshot('10-qisman.png', { scroll: '.receiving-topbar' });
  await click('[data-testid="receiving-save"]', 'Saqlash');
  await confirmDialog('Saqlash', /4 ta tovar omborga kirim qilinadi, 4 tasining narxi yangilanadi\. Hozir 100 000 UZS to‘lanadi \(Kassadan naqd\), nasiyaga 337 500 UZS yoziladi/);
  await wait(`document.querySelector('.receiving-crumb')?.textContent.includes('KR-00003')`);
  await wait(`location.pathname === '/inventory/receiving/6'`);
  const posted = await browser.evaluate(`documentsQA.requests.find(row => row.method === 'POST' && row.path === '/api/v1/inventory/documents/').body`);
  assert.equal(posted.kind, 'intake');
  assert.equal(posted.supplier_id, 3);
  assert.deepEqual([posted.payment_terms, posted.payment_method, posted.paid_now_amount, posted.paid_now_currency], ['partial', 'cash', '100000.00', 'UZS']);
  assert.deepEqual(posted.lines.map(line => [line.product_variant_id, line.quantity, line.cost_price, line.new_price_recommended, line.new_price_partner, line.new_price_min]), [
    [51, '10', '5000', '25000', '6000', null], [52, '12.5', '15000', '19000', '17000', null], [60, '3', '40000', '49000', '44000', null], [53, '4', '20000', '30000', '22000', '24000'],
  ]);
  assert.equal(await browser.evaluate(`documentsQA.variants.find(variant => variant.id === 52).price_recommended`), '19000.00');
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[data-testid="receiving-search"], ${SEARCH}'))`), false, 'a saved delivery is read-only');
  assert.equal(await text('[data-testid="receiving-payment"]'), 'Nasiya · qisman to‘langan');
  await wait(`${plain(`document.querySelector('[data-testid="supplier-terms-summary"]')?.textContent`)}.includes('qarzimiz 1 837 500 UZS')`);
  assert.match(await text('[data-testid="supplier-terms-summary"]'), /Qisman to‘lab · Kassadan naqd ?To‘langan ?100 000 UZS ?Qoldi ?337 500 UZS/);
  await screenshot('04-saqlangan-qabul.png');
  await click('button', 'To‘lov kiritish');
  await wait(`document.querySelector('dialog[open]')?.textContent.includes('Ta’minotchi bilan hisob-kitob')`);
  await screenshot('05-tolov-kiritish.png');
  await browser.evaluate(`document.querySelector('dialog[open] .dialog-header button').click()`);
  console.log('PASS saving puts the goods into stock with their new prices and opens the supplier’s payment');

  // 10. A storekeeper without the Ulgurji 2 right never sees it: not in the table, ⚙, header or file lines.
  // The same synthetic login stands in for the storekeeper, so forget the owner's ⚙ choice first.
  await browser.evaluate(`sessionStorage.setItem('receivingQA.staff', '1'); localStorage.removeItem('ilbi_qabul_ustunlari:41:7')`);
  await browser.call('Page.navigate', { url: `${base}/inventory/receiving/new` });
  await wait(`Boolean(document.querySelector('[data-testid="receiving-sheet"]'))`);
  await scan('00051');
  await wait(`${field('Qoralama mahsuloti: asl narx')}?.value === '5 000'`);
  assert.deepEqual(await headers(), ['Mahsulot nomi', 'Shtrix-kod', 'Qoldiq', 'Soni', 'O‘lchov birligi', 'Asl narx', 'Ulgurji 1', 'Sotuv narxi', 'Ustama, %', 'Marja, %', 'Summa']);
  await attach('qabul.csv', 'Shtrix-kod;Soni;Asl narx;Ulgurji 2;Sotuv narxi\n00053;4;20000;24000;30000\n');
  await wait(`Boolean(${field('Guruch / Devzira: soni')})`);
  // ✕ takes out a row added by mistake.
  await press('Guruch / Devzira qatorini olib tashlash');
  await wait(`!${field('Guruch / Devzira: soni')}`);
  assert.equal(await rowCount(), 1);
  await press('Sozlamalar: ustunlar');
  await wait(`Boolean(document.querySelector('[data-testid="receiving-settings"]'))`);
  const staffPage = await browser.evaluate(plain('document.body.innerText'));
  assert.doesNotMatch(staffPage, /Ulgurji 2/);
  assert.equal(await browser.evaluate(`document.body.innerHTML.includes('ulgurji 2')`), false);
  await screenshot('06-ulgurji2-ruxsatsiz.png');
  await browser.evaluate(`document.querySelector('dialog[open] .dialog-header button').click()`);
  await type('Qoralama mahsuloti: soni', '1');
  await click('[data-testid="receiving-save"]', 'Saqlash');
  await confirmDialog('Saqlash');
  await wait(`location.pathname !== '/inventory/receiving/new' && /KR-\\d+/.test(document.querySelector('.receiving-crumb')?.textContent || '')`);
  const staffLines = await browser.evaluate(`documentsQA.requests.filter(row => row.method === 'POST' && row.path === '/api/v1/inventory/documents/').at(-1).body.lines`);
  assert.deepEqual(staffLines.map(line => [line.product_variant_id, line.new_price_min]), [[51, null]], 'nothing is sent for Ulgurji 2');
  console.log('PASS without the Ulgurji 2 right it is nowhere: table, ⚙, header rules, file lines, request');

  // 11. A clerk without purchase prices: no Asl narx, ustama, marja or sums; prices read-only.
  await browser.evaluate(`sessionStorage.removeItem('receivingQA.staff'); sessionStorage.setItem('documentsQA.clerk', '1')`);
  await browser.call('Page.navigate', { url: `${base}/inventory/receiving/new` });
  await wait(`Boolean(document.querySelector('[data-testid="receiving-sheet"]'))`);
  await scan('00052');
  await wait(`Boolean(${field('Guruch / Lazer: soni')})`);
  assert.deepEqual(await headers(), ['Mahsulot nomi', 'Shtrix-kod', 'Qoldiq', 'Soni', 'O‘lchov birligi', 'Ulgurji 1', 'Sotuv narxi']);
  const clerkPage = await browser.evaluate(plain('document.querySelector("[data-testid=receiving-sheet]").innerText'));
  assert.doesNotMatch(clerkPage, /Asl narx|Ustama|Marja|Qabul summasi|Ulgurji 2|To‘lov/);
  assert.match(clerkPage, /Umumiy miqdori: 1,00 Sotuv summasi: 18 000 UZS/);
  await screenshot('07-kassir-narxsiz.png');
  console.log('PASS a clerk sees no purchase price, ustama, marja or sums');

  // 12. A phone screen keeps the sheet usable.
  // The clerk's sheet is unsaved, so the browser asks before leaving: say yes.
  await browser.evaluate(`sessionStorage.removeItem('documentsQA.clerk')`);
  const leaving = browser.call('Page.navigate', { url: `${base}/inventory/receiving/5` });
  await delay(400);
  await browser.call('Page.handleJavaScriptDialog', { accept: true }).catch(() => null);
  await leaving;
  await wait(`Boolean(${field('Qoralama mahsuloti: soni')})`);
  assert.equal(await value('Qoralama mahsuloti: sotuv narxi'), '11 000', 'a saved draft keeps its typed price');
  await screenshot('08-qoralama-telefonda.png', { width: 390, height: 844 });
  assert.deepEqual(browser.errors.filter(error => !/favicon|ResizeObserver/.test(error)), []);
  console.log('PASS a saved draft opens with its typed price; no console errors');
} finally {
  await browser?.close();
  await server?.close();
}
