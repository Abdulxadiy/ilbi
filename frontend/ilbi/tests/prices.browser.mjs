// Prices (/catalog/prices) in a real browser against a synthetic API that starts from the
// server's own answers for a made-up sample shop: the revaluation table with stock, the last
// purchase price and the markup, typing a price, a markup rule with rounding for the ticked
// rows, edits that survive filters and tabs, a product someone else changed meanwhile (409),
// saving as one batch, the history with its filters and Excel file, a phone screen, a
// storekeeper who may change prices but sees no purchase prices, and a viewer who only sees the
// history. Set PRICES_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installPricesFixture } from './browser/pricesFixture.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.PRICES_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPricesFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n'
      + JSON.stringify(await browser.evaluate('window.pricesQA?.requests.slice(-4)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ').replace(/\\s+/g, ' ')`;
  const text = selector => browser.evaluate(plain(`document.querySelector(${js(selector)})?.textContent`));
  const toasts = () => browser.evaluate(plain(`document.querySelector('.toast-container')?.textContent`));
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})]
      .filter(node => !node.closest('dialog:not([open])') && !node.closest('[hidden]') && node.textContent.replace(/\\s+/g, ' ').trim() === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const choose = async (label, option) => {
    await browser.evaluate(`[...document.querySelectorAll('[aria-haspopup="listbox"][aria-label=${js(label)}]')].find(node => !node.closest('[hidden]')).click()`);
    await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.trim() === ${js(option)})`);
    await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === ${js(option)}).click()`);
  };
  const type = (selector, value) => browser.evaluate(`(() => {
    const input = [...document.querySelectorAll(${js(selector)})].find(node => !node.closest('[hidden]'));
    if (!input) throw Error('Missing input: ' + ${js(selector)});
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const tick = label => browser.evaluate(`(() => {
    const box = document.querySelector('input[type="checkbox"][aria-label=${js(label)}]')
      || [...document.querySelectorAll('label')].find(node => node.textContent.includes(${js(label)}))?.querySelector('input[type="checkbox"]');
    if (!box) throw Error('Missing checkbox: ' + ${js(label)});
    box.click();
  })()`);
  const value = label => browser.evaluate(`document.querySelector('input[aria-label=${js(label)}]')?.value`);
  const requests = (method, pattern) => browser.evaluate(`pricesQA.requests.filter(row => row.method === ${js(method)} && new RegExp(${js(pattern)}).test(row.path))`);
  const lastTable = () => browser.evaluate(`pricesQA.requests.filter(row => row.path === '/api/v1/catalog/prices/').at(-1)?.params`);
  const lastHistory = () => browser.evaluate(`pricesQA.requests.filter(row => row.path === '/api/v1/catalog/prices/history/').at(-1)?.params`);
  const rowText = (testId, name) => browser.evaluate(plain(`[...document.querySelectorAll('[data-testid="${testId}"] tbody tr')].find(row => row.querySelector('.price-product-name')?.textContent === ${js(name)})?.textContent`));
  const settled = testId => wait(`document.querySelector('[data-testid="${testId}"]')?.getAttribute('aria-busy') === 'false'`);
  const waitNames = async (testId, expected) => {
    await wait(`JSON.stringify([...document.querySelectorAll('[data-testid="${testId}"] tbody tr .price-product-name')].map(node => node.textContent)) === ${js(JSON.stringify(expected))}`);
  };
  const confirmDialog = async (button, pattern) => {
    await wait(`Boolean(document.querySelector('dialog[open]'))`);
    if (pattern) assert.match(await text('dialog[open]'), pattern);
    await click('dialog[open] button', button);
    await wait(`!document.querySelector('dialog[open]')`);
  };
  const screenshot = async (name, { width = 1440, height = 900, view = null } = {}) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(250);
    await browser.evaluate(view ? `document.querySelector(${js(view)}).scrollIntoView({ block: 'start' })` : 'window.scrollTo(0, 0)');
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    if (width !== 1440 || height !== 900) await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  // On a 1440 px screen a table fits its card without scrolling sideways.
  const fitsScreen = async testId => {
    const box = await browser.evaluate(`(() => {
      const box = document.querySelector('[data-testid="${testId}"]').parentElement;
      return { scroll: box.scrollWidth, client: box.clientWidth, columns: [...box.querySelectorAll('thead th')].map(node => node.textContent + ' ' + Math.round(node.getBoundingClientRect().width)) };
    })()`);
    assert.ok(box.scroll <= box.client + 1, `${testId} fits 1440 px: ${JSON.stringify(box)}`);
  };
  const UZS = ['Choy 100 g', 'Guruch', 'Mineral suv 1,5 l', 'Non', 'Olma sharbati 1 l', 'Shakar', 'Sut 1 l', 'Tuxum'];

  // 1. The menu leads to the revaluation table: stock, last purchase price, markup, three prices.
  await browser.call('Page.navigate', { url: `${base}/catalog/prices` });
  await waitNames('price-table', UZS);
  const data = await browser.evaluate('pricesQA.data');
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('a[href="/catalog/prices"]')].some(node => node.textContent.trim() === 'Narxlar')`), true);
  assert.equal(await browser.evaluate(`document.querySelector('a[href="/catalog"]')?.classList.contains('active')`), false);
  assert.deepEqual(await lastTable(), { currency: 'UZS', page: '1', page_size: '50' });
  assert.equal(await browser.evaluate(`document.querySelector('[role="tab"][aria-selected="true"]').textContent`), 'Qayta baholash');
  assert.match(await rowText('price-table', 'Sut 1 l'), /SKU 000001 · Oziq-ovqat.*40 dona.*9 500 UZS.*ustama \+31,6%/);
  assert.deepEqual(
    [await value('Sut 1 l: tavsiya narxi'), await value('Sut 1 l: minimal narx'), await value('Sut 1 l: hamkor narxi')],
    ['12 500', '11 000', '10 500'],
  );
  assert.match(await rowText('price-table', 'Shakar'), /0 kg—/);
  await fitsScreen('price-table');
  await screenshot('01-qayta-baholash.png');
  console.log('PASS the menu opens the revaluation table with stock, last purchase price, markup and three prices');

  // 2. Filters: search, category with its products, in stock only, the other currency.
  await type('input[aria-label="Tovar qidirish"]', 'sut');
  await waitNames('price-table', ['Sut 1 l']);
  assert.deepEqual(await lastTable(), { currency: 'UZS', search: 'sut', page: '1', page_size: '50' });
  await type('input[aria-label="Tovar qidirish"]', '');
  await waitNames('price-table', UZS);
  await choose('Kategoriya', 'Ichimliklar');
  await waitNames('price-table', ['Choy 100 g', 'Mineral suv 1,5 l', 'Olma sharbati 1 l']);
  assert.equal((await lastTable()).category, String(data.categories.find(row => row.name === 'Ichimliklar').id));
  await choose('Kategoriya', 'Barcha kategoriyalar');
  await tick('Faqat omborda bor tovarlar');
  await waitNames('price-table', UZS.filter(name => name !== 'Shakar'));
  assert.equal((await lastTable()).in_stock, 'true');
  await tick('Faqat omborda bor tovarlar');
  await choose('Valyuta', 'USD — dollar');
  await waitNames('price-table', ['Kofe mashinasi']);
  assert.match(await rowText('price-table', 'Kofe mashinasi'), /\$85\.00.*ustama \+41,2%/);
  await choose('Valyuta', 'UZS — so‘m');
  await waitNames('price-table', UZS);
  console.log('PASS search, category, stock and currency filters ask the server and narrow the table');

  // 3. Typing a price marks it, shows the price now and the new markup, and offers saving.
  await type('input[aria-label="Sut 1 l: tavsiya narxi"]', '13 000');
  await wait(`Boolean(document.querySelector('[data-testid="price-save-bar"]'))`);
  assert.match(await text('[data-testid="price-save-bar"]'), /1 ta tovar narxi o‘zgartirildi/);
  assert.equal(await browser.evaluate(`document.querySelector('input[aria-label="Sut 1 l: tavsiya narxi"]').dataset.edited`), 'true');
  assert.match(await rowText('price-table', 'Sut 1 l'), /hozir 12 500 UZS.*ustama \+36,8%/);
  // Typing the price it already has drops the edit again.
  await type('input[aria-label="Sut 1 l: minimal narx"]', '11 000');
  assert.match(await text('[data-testid="price-save-bar"]'), /1 ta tovar/);
  console.log('PASS a typed price is marked with the price now and the new markup');

  // 4. A markup rule with rounding for the ticked rows; a product without a purchase price is named.
  await tick('Non: belgilash');
  await tick('Tuxum: belgilash');
  await tick('Shakar: belgilash');
  await choose('Usul', 'Kirim narxiga ustama');
  await type('input[aria-label="Qiymat"]', '50');
  await choose('Yaxlitlash', '100 so‘mgacha');
  await click('[data-testid="price-bulk"] button', '3 ta tovarga qo‘llash');
  await wait(`document.querySelector('input[aria-label="Tuxum: tavsiya narxi"]').value === '1 800'`);
  assert.equal(await value('Non: tavsiya narxi'), '4 500');
  assert.equal(await value('Shakar: tavsiya narxi'), '13 000');
  assert.match(await toasts(), /2 ta tovarga tavsiya narxi hisoblandi/);
  assert.match(await toasts(), /1 ta tovar o‘zgarmadi \(kirim narxi yo‘q\): Shakar/);
  assert.match(await text('[data-testid="price-save-bar"]'), /3 ta tovar narxi o‘zgartirildi/);
  await screenshot('02-ustama-bilan.png');
  console.log('PASS a markup rule prices the ticked rows, rounds up, and names the one without a purchase price');

  // 5. Edits survive another filter and a look at the history.
  await type('input[aria-label="Tovar qidirish"]', 'choy');
  await waitNames('price-table', ['Choy 100 g']);
  assert.match(await text('[data-testid="price-save-bar"]'), /3 ta tovar/);
  await type('input[aria-label="Tovar qidirish"]', '');
  await waitNames('price-table', UZS);
  await click('[role="tab"]', 'Narx tarixi');
  await wait(`Boolean(document.querySelector('[data-testid="price-history"] tbody tr .price-product-name'))`);
  await click('[role="tab"]', 'Qayta baholash');
  await wait(`document.querySelector('input[aria-label="Sut 1 l: tavsiya narxi"]')?.value === '13 000'`);
  assert.equal(await value('Non: tavsiya narxi'), '4 500');
  console.log('PASS typed prices survive a filter and a look at the history');

  // 6. Someone changed bread meanwhile: nothing is saved, bread is marked with its price now.
  await browser.evaluate('pricesQA.conflictOnce = true');
  await click('[data-testid="price-save-bar"] button', 'Saqlash');
  await confirmDialog('Saqlash', /3 ta tovar narxi o‘zgaradi/);
  await wait(`Boolean(document.querySelector('.price-row[data-conflict="true"]'))`);
  const [first] = await requests('POST', '/revalue/$');
  assert.deepEqual(first.body, {
    lines: [
      { variant_id: data.ids['Sut 1 l'], price_recommended: '13000', seen: { price_recommended: '12500.00' } },
      { variant_id: data.ids.Non, price_recommended: '4500', seen: { price_recommended: '4200.00' } },
      { variant_id: data.ids.Tuxum, price_recommended: '1800', seen: { price_recommended: '1600.00' } },
    ],
    note: '',
  });
  // The same words the server wrote for this case when the fixture was recorded.
  assert.ok((await toasts()).includes(data.conflict.detail.replace(/ /g, ' ')), await toasts());
  await wait(`/hozir 4 300 UZS/.test(${plain(`[...document.querySelectorAll('.price-row')].find(row => row.querySelector('.price-product-name')?.textContent === 'Non')?.textContent`)})`);
  assert.match(await rowText('price-table', 'Non'), /Boshqa joyda o‘zgargan.*hozir 4 300 UZS/);
  assert.equal(await value('Non: tavsiya narxi'), '4 500');
  assert.match(await text('[data-testid="price-save-bar"]'), /1 tasi boshqa joyda o‘zgargan/);
  await screenshot('03-boshqa-joyda-ozgargan.png', { view: '.price-row[data-conflict="true"]' });
  console.log('PASS a price changed elsewhere stops the save and is marked with the price now');

  // 7. Saved after checking: one batch, new prices in the table, a link to the history.
  await type('input[aria-label="Izoh"]', 'Ta’minotchi narxi oshdi');
  await click('[data-testid="price-save-bar"] button', 'Saqlash');
  await confirmDialog('Saqlash');
  await wait(`Boolean(document.querySelector('[role="status"]')?.textContent.includes('3 ta tovar narxi saqlandi'))`);
  const second = (await requests('POST', '/revalue/$')).at(-1);
  assert.deepEqual(second.body.lines[1].seen, { price_recommended: '4300.00' });
  assert.equal(second.body.note, 'Ta’minotchi narxi oshdi');
  await wait(`document.querySelector('input[aria-label="Non: tavsiya narxi"]')?.value === '4 500' && !document.querySelector('[data-testid="price-save-bar"]')`);
  assert.equal(await browser.evaluate(`document.querySelectorAll('.price-input[data-edited]').length`), 0);
  assert.match(await rowText('price-table', 'Tuxum'), /ustama \+56,5%/);
  console.log('PASS the save is one batch, the table shows the new prices and nothing stays marked');

  // 8. The batch in the history.
  await click('[role="status"] button', 'Narx tarixida ko‘rish');
  await wait(`location.search.includes('bolim=tarix') && location.search.includes('batch=')`);
  await waitNames('price-history', ['Tuxum', 'Non', 'Sut 1 l']);
  assert.match(await text('[data-testid="price-scope-batch"]'), /Bitta saqlash/);
  assert.match(await rowText('price-history', 'Non'), /SKU 000002 · UZS.*Qayta baholash.*Ta’minotchi narxi oshdi.*4 300 → 4 500.*3 800.*3 500.*3 000.*ustama \+50%.*Sessiya Sinov/);
  await browser.evaluate(`document.querySelector('[data-testid="price-scope-batch"] button').click()`);
  await wait(`!location.search.includes('batch=')`);
  await wait(`document.querySelectorAll('[data-testid="price-history"] tbody tr .price-product-name').length === ${data.history.length + 4}`);
  assert.match(await rowText('price-history', 'Choy 100 g'), /Kirim.*KR-00001.*21 000 → 22 000.*20 000 → 21 000/);
  await fitsScreen('price-history');
  await screenshot('04-narx-tarixi.png');
  console.log('PASS a saved batch opens in the history; all changes come back when its chip is removed');

  // 9. History filters: source, search by document number, the days, and the owner's Excel file.
  await choose('Manba', 'Kirim');
  await waitNames('price-history', ['Choy 100 g']);
  assert.equal((await lastHistory()).source, 'intake');
  await choose('Manba', 'Barcha manbalar');
  await type('input[aria-label="Tarixdan qidirish"]', 'KR-00001');
  await waitNames('price-history', ['Choy 100 g']);
  await type('input[aria-label="Tarixdan qidirish"]', '');
  await wait(`document.querySelectorAll('[data-testid="price-history"] tbody tr .price-product-name').length === ${data.history.length + 4}`);
  await click('button', 'Bugun');
  const today = shopDayKey();
  await wait(`(() => {
    const last = pricesQA.requests.filter(row => row.path === '/api/v1/catalog/prices/history/').at(-1)?.params;
    return last?.date_from === ${js(today)} && last?.date_to === ${js(today)} && !last.search;
  })()`);
  await settled('price-history');
  const todays = await browser.evaluate(`pricesQA.history.filter(row => new Date(new Date(row.changed_at).getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10) === ${js(today)}).length`);
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="price-history"] tbody tr .price-product-name').length`), todays);
  await click('button', 'Excelga yuklash');
  await wait('pricesQA.downloads.length === 1');
  assert.deepEqual(await browser.evaluate('pricesQA.downloads'), [`ilbi-narx-tarixi-${today}-${today}.xlsx`]);
  assert.deepEqual((await requests('GET', '/history/export/$')).at(-1).params, { date_from: today, date_to: today });
  console.log('PASS the history filters by source, document number and days; Excel follows the filters');

  // 10. One product's history from its card (a new page load starts from the recorded answers).
  await browser.call('Page.navigate', { url: `${base}/catalog/prices?bolim=tarix&variant=${data.ids['Sut 1 l']}` });
  await waitNames('price-history', ['Sut 1 l', 'Sut 1 l']);
  assert.match(await text('[data-testid="price-history"] tbody'), /Tahrir.*12 000 → 12 500.*Yangi tovar.*12 000/);
  assert.match(await text('[data-testid="price-scope-variant"]'), /Bitta tovar: Sut 1 l/);
  assert.equal((await lastHistory()).variant, String(data.ids['Sut 1 l']));
  console.log('PASS a product card link opens that product’s history');

  // 11. On a phone the page fits and the table scrolls inside its card.
  await browser.call('Page.navigate', { url: `${base}/catalog/prices` });
  await waitNames('price-table', UZS);
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await delay(300);
  const fits = await browser.evaluate(`(() => {
    const table = document.querySelector('[data-testid="price-table"]').closest('.table-responsive');
    return { page: document.documentElement.scrollWidth <= innerWidth + 1, scrolls: table.scrollWidth > table.clientWidth };
  })()`);
  assert.deepEqual(fits, { page: true, scrolls: true });
  await screenshot('05-telefon.png', { width: 390, height: 844 });
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('PASS on a phone the page fits and the table scrolls inside its card');

  // 12. A storekeeper may change prices but never sees what the shop paid.
  await browser.evaluate(`sessionStorage.setItem('pricesQA.role', 'keeper')`);
  await browser.call('Page.navigate', { url: `${base}/catalog/prices` });
  await waitNames('price-table', UZS);
  assert.doesNotMatch(await text('[data-testid="price-table"] thead'), /kirim/i);
  assert.doesNotMatch(await text('[data-testid="price-table"]'), /ustama/);
  await browser.evaluate(`document.querySelector('[aria-haspopup="listbox"][aria-label="Usul"]').click()`);
  await wait(`document.querySelectorAll('[role="option"]').length > 0`);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes('ustama'))`), false);
  await browser.evaluate(`document.querySelector('[aria-haspopup="listbox"][aria-label="Usul"]').click()`);
  await type('input[aria-label="Guruch: tavsiya narxi"]', '18500');
  await click('[data-testid="price-save-bar"] button', 'Saqlash');
  await confirmDialog('Saqlash');
  await wait(`Boolean(document.querySelector('[role="status"]')?.textContent.includes('1 ta tovar narxi saqlandi'))`);
  await click('[role="tab"]', 'Narx tarixi');
  await waitNames('price-history', ['Guruch', ...(await browser.evaluate('pricesQA.history.slice(1).map(row => row.product_name)'))]);
  assert.doesNotMatch(await text('[data-testid="price-history"] thead'), /Kirim narxi/);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Excelga yuklash'))`), false);
  console.log('PASS a storekeeper changes prices without seeing purchase prices or the Excel file');

  // 13. Someone who may only look at products sees the history and nothing else.
  await browser.evaluate(`sessionStorage.setItem('pricesQA.role', 'viewer')`);
  await browser.call('Page.navigate', { url: `${base}/catalog/prices` });
  await wait(`Boolean(document.querySelector('[data-testid="price-history"] tbody tr .price-product-name'))`);
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[role="tab"]')].map(node => node.textContent)`), ['Narx tarixi']);
  assert.equal((await requests('GET', '^/api/v1/catalog/prices/$')).length, 0);
  assert.doesNotMatch(await text('[data-testid="price-history"]'), /ustama/);
  console.log('PASS a viewer sees only the history');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
