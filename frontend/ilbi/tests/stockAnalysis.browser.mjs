// Warehouse analysis (/inventory/analysis) in a real browser against a synthetic API that answers
// with the server's own figures for a made-up sample shop: the recommended order grouped by
// supplier, a product's norm and the shop's planning rule, one supplier's Excel file and a draft
// intake made from it, stock on a date and the movements of a period, ABC, out-of-stock days,
// frozen money, unsold goods, the currency, category and search filters, a phone screen, and a
// storekeeper who sees neither purchase prices nor suppliers. Set STOCK_ANALYSIS_SHOTS to a
// folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installStockAnalysisFixture } from './browser/stockAnalysisFixture.js';
import { presetRange } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';
import { analysisFileName, draftLines, draftNote, supplierFileName } from '../src/utils/stockAnalysis.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.STOCK_ANALYSIS_SHOTS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installStockAnalysisFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n'
      + JSON.stringify(await browser.evaluate('window.stockAnalysisQA?.requests.slice(-6)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const text = selector => browser.evaluate(plain(`document.querySelector(${js(selector)})?.textContent`));
  // A closed dialog keeps its buttons in the page; they are never the target.
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})]
      .filter(node => !node.closest('dialog:not([open])') && node.textContent.replace(/\\s+/g, ' ').trim() === ${js(label)}).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const tick = label => browser.evaluate(`(() => {
    const box = [...document.querySelectorAll('label')].find(node => node.textContent.includes(${js(label)}))?.querySelector('input[type="checkbox"]');
    if (!box) throw Error('Missing checkbox: ' + ${js(label)});
    box.click();
  })()`);
  const setValue = (selector, value) => browser.evaluate(`(() => {
    const input = document.querySelector(${js(selector)});
    if (!input) throw Error('Missing input: ' + ${js(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const requests = (method, pattern) => browser.evaluate(`stockAnalysisQA.requests.filter(row => row.method === ${js(method)} && new RegExp(${js(pattern)}).test(row.path))`);
  const asked = kind => browser.evaluate(`stockAnalysisQA.requests.filter(row => row.path === '/api/v1/analytics/stock/${kind}/').at(-1)?.params`);
  const askedCount = kind => browser.evaluate(`stockAnalysisQA.requests.filter(row => row.path === '/api/v1/analytics/stock/${kind}/').length`);
  const waitAsked = (kind, params) => wait(`JSON.stringify(stockAnalysisQA.requests.filter(row => row.path === '/api/v1/analytics/stock/${kind}/').at(-1)?.params) === ${js(JSON.stringify(params))}`);
  const settled = () => wait(`Boolean(document.querySelector('[data-testid="stock-analysis-report"][aria-busy="false"]'))`);
  // On a 1440 px screen every report table fits its card without scrolling sideways.
  const fitsScreen = async testId => {
    const box = await browser.evaluate(`(() => {
      const box = document.querySelector('[data-testid="${testId}"]').parentElement;
      return { scroll: box.scrollWidth, client: box.clientWidth, columns: [...box.querySelectorAll('thead th')].map(node => node.textContent + ' ' + Math.round(node.getBoundingClientRect().width)) };
    })()`);
    assert.ok(box.scroll <= box.client + 1, `${testId} fits 1440 px: ${JSON.stringify(box)}`);
  };
  const rows = testId => browser.evaluate(`document.querySelectorAll('[data-testid="${testId}"] tbody tr').length`);
  const names = testId => browser.evaluate(`[...document.querySelectorAll('[data-testid="${testId}"] tbody tr .stock-product-name')].map(node => node.firstChild.textContent)`);
  const rowText = (testId, name) => browser.evaluate(plain(`[...document.querySelectorAll('[data-testid="${testId}"] tbody tr')].find(row => row.querySelector('.stock-product-name')?.firstChild.textContent === ${js(name)})?.textContent`));
  const selectedTab = () => browser.evaluate(`document.querySelector('[role="tab"][aria-selected="true"]')?.textContent`);
  const downloads = () => browser.evaluate('stockAnalysisQA.downloads');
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
  const today = shopDayKey();

  // 1. The menu leads to the recommended order: what to order, grouped by supplier.
  await browser.call('Page.navigate', { url: `${base}/inventory/analysis` });
  await wait(`Boolean(document.querySelector('[data-testid="reorder-table"]'))`);
  const data = await browser.evaluate('stockAnalysisQA.data');
  assert.equal(await selectedTab(), 'Buyurtma tavsiyasi');
  assert.deepEqual(await asked('reorder'), { currency: 'UZS' });
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('a[href="/inventory/analysis"]')].some(node => node.textContent.trim() === 'Ombor tahlili')`), true);
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[data-testid="reorder-group"] strong')].map(node => node.textContent)`),
    ['Alfa Savdo', 'Beta Ulgurji', 'Gamma Distribyutor']);
  assert.equal(await rows('reorder-table'), 3 + 6);
  assert.match(await rowText('reorder-table', 'Tuxum'), /120 dona.*38,2 dona.*3,1 kunkeladi 3 kunda.*382 dona.*min 30.*263 dona.*Buyurtma kerak/);
  assert.match(await rowText('reorder-table', 'Sut 1 l'), /keladi 1 kunda \(o‘zi\)/);
  assert.match(await rowText('reorder-table', 'Kungaboqar yog‘i 1 l'), /0 dona.*Tugagan/);
  const cards = await text('[data-testid="reorder-report"]');
  assert.match(cards, /Buyurtma kerak6 ta tovar/);
  assert.match(cards, /Buyurtma summasi1 239 250/);
  assert.match(cards, /O‘rtacha sotuv: 07\.11\.2026 – 06\.12\.2026 \(30 kun\) · yetkazib berish 3 kun · buyurtma 7 kunga/);
  await fitsScreen('reorder-table');
  await screenshot('01-buyurtma-tavsiyasi.png');
  console.log('PASS the recommended order opens from the menu, grouped by supplier, with norms and states');

  // 2. "Hammasini ko‘rsatish" adds the goods that need no order, and goes back.
  await tick('Hammasini ko‘rsatish');
  await waitAsked('reorder', { currency: 'UZS', all: '1' });
  await settled();
  assert.equal(await rows('reorder-table') - await browser.evaluate(`document.querySelectorAll('[data-testid="reorder-group"]').length`), 10);
  assert.match(await rowText('reorder-table', 'Choy 100 g'), /Yetarli/);
  await tick('Hammasini ko‘rsatish');
  await waitAsked('reorder', { currency: 'UZS' });
  await settled();
  console.log('PASS the whole list shows the goods that need no order too');

  // 3. A product's norm reads its minimum and own delivery days.
  await browser.evaluate(`document.querySelector('button[aria-label="Sut 1 l: me’yor"]').click()`);
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="norm-dialog"]'))`);
  assert.equal(await browser.evaluate(`document.querySelector('dialog[open] input[aria-label="Minimal qoldiq"]').value`), '12');
  assert.equal(await browser.evaluate(`document.querySelector('dialog[open] input[aria-label="Yetkazib berish kunlari"]').value`), '1');
  assert.match(await text('dialog[open] [data-testid="norm-dialog"]'), /Norma hozir: 48 dona = kunlik o‘rtacha × \(1 \+ 7 kun\), minimaldan kam emas\..*Buyurtma tavsiyasi: 5 dona/);
  assert.equal((await requests('GET', '/stock-norms/\\d+/$')).at(-1).path, `/api/v1/inventory/stock-norms/${data.ids['Sut 1 l']}/`);
  await click('dialog[open] button', 'Yopish');
  await wait(`!document.querySelector('dialog[open] [data-testid="norm-dialog"]')`);
  console.log('PASS a product’s norm shows its minimum, its own delivery days and the order it gives');

  // 4. One supplier’s order as its own Excel file, and the whole list.
  await browser.evaluate(`document.querySelector('button[aria-label="Alfa Savdo: buyurtma Excel fayli"]').click()`);
  await wait('stockAnalysisQA.downloads.length === 1');
  assert.deepEqual(await downloads(), [supplierFileName('Alfa Savdo', 'UZS', today)]);
  assert.deepEqual((await requests('GET', '/reorder/export/$')).at(-1).params, { currency: 'UZS', supplier: 'Alfa Savdo' });
  await click('[data-testid="stock-analysis-filters"] button', 'Excel');
  await wait('stockAnalysisQA.downloads.length === 2');
  assert.equal((await downloads())[1], analysisFileName('reorder', 'UZS', today));
  assert.deepEqual((await requests('GET', '/reorder/export/$')).at(-1).params, { currency: 'UZS' });
  console.log('PASS one supplier’s order and the whole list download as Excel files');

  // 5. A draft intake for Alfa Savdo: the server's list for that supplier, after a confirmation.
  const alfa = data.reorder.groups.find(group => group.supplier === 'Alfa Savdo');
  await browser.evaluate(`[...document.querySelectorAll('[data-testid="reorder-group"]')].find(row => row.querySelector('strong').textContent === 'Alfa Savdo')
    .querySelector('button:not([aria-label])').click()`);
  await wait(`Boolean(document.querySelector('dialog[open]')?.textContent.includes('Qoralama yaratish'))`);
  assert.deepEqual(await asked('reorder'), { currency: 'UZS', supplier: 'Alfa Savdo' });
  assert.match(await text('dialog[open]'), /Alfa Savdo: 2 ta tovar buyurtma miqdori bilan kirim qoralamasiga qo‘shiladi\. Ombor qoldig‘i o‘zgarmaydi/);
  await click('dialog[open] button', 'Qoralama yaratish');
  await wait(`stockAnalysisQA.requests.some(row => row.method === 'POST' && row.path === '/api/v1/inventory/documents/')`);
  const [draft] = await requests('POST', '^/api/v1/inventory/documents/$');
  const { idempotency_key: key, ...body } = draft.body;
  assert.match(key, UUID);
  assert.deepEqual(body, {
    kind: 'intake', supplier_id: alfa.supplier_id, note: draftNote(alfa, today),
    lines: draftLines(data.reorder_alfa.rows.filter(row => Number(row.order) > 0), { money: true }),
  });
  assert.deepEqual(body.lines.map(line => [line.quantity, line.cost_price]), [['263.000', '1150.00'], ['5.000', '9500.00']]);
  await wait(`location.pathname === '/inventory/documents/${data.draft.id}'`);
  await wait(`Boolean(document.querySelector('[data-testid="document-lines"]')?.textContent.includes('Tuxum'))`);
  await screenshot('02-kirim-qoralamasi.png');
  console.log('PASS a draft intake is made from one supplier’s order and opens for checking');

  // 6. Frozen money; a minimum of 40 for tea is saved from here.
  await browser.call('Page.navigate', { url: `${base}/inventory/analysis?tahlil=muzlagan` });
  await wait(`Boolean(document.querySelector('[data-testid="frozen-table"]'))`);
  assert.equal(await selectedTab(), 'Muzlagan mablag‘');
  assert.deepEqual(await asked('frozen'), { currency: 'UZS' });
  assert.deepEqual(await names('frozen-table'), data.frozen.rows.map(row => row.name));
  assert.match(await text('[data-testid="frozen-report"]'), /Muzlagan mablag‘4 938 680 UZS65,2% butun ombor qoldig‘idan/);
  assert.match(await rowText('frozen-table', 'Gugurt'), /100 dona.*sotilmayapti.*100,0%/);
  await fitsScreen('frozen-table');
  await screenshot('03-muzlagan-mablag.png');
  const frozenAsked = await askedCount('frozen');
  await browser.evaluate(`document.querySelector('button[aria-label="Choy 100 g: me’yor"]').click()`);
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="norm-dialog"]'))`);
  await setValue('dialog[open] input[aria-label="Minimal qoldiq"]', '40');
  await click('dialog[open] button', 'Saqlash');
  await wait(`!document.querySelector('dialog[open] [data-testid="norm-dialog"]')`);
  assert.deepEqual((await requests('PUT', '/stock-norms/\\d+/$')).map(row => [row.path, row.body]),
    [[`/api/v1/inventory/stock-norms/${data.ids['Choy 100 g']}/`, { min_quantity: '40', lead_days: null }]]);
  await wait(`stockAnalysisQA.requests.filter(row => row.path === '/api/v1/analytics/stock/frozen/').length > ${frozenAsked}`);
  console.log('PASS frozen money lists the excess stock, and a minimum saved there asks the list again');

  // 7. The recommendation follows the new minimum and the shop’s planning rule.
  await click('[role="tab"]', 'Buyurtma tavsiyasi');
  await wait(`Boolean(document.querySelector('[data-testid="reorder-table"]'))`);
  assert.equal(await browser.evaluate('location.search'), '');
  await settled();
  assert.match(await rowText('reorder-table', 'Choy 100 g'), /19 dona.*min 40.*21 dona.*Buyurtma kerak/);
  await click('button', 'Sozlash');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="planning-settings"]'))`);
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('dialog[open] [data-testid="planning-settings"] input')].map(node => node.value)`), ['30', '3', '7']);
  await setValue('dialog[open] input[aria-label="Buyurtma necha kunga yetsin"]', '10');
  await click('dialog[open] button', 'Saqlash');
  await wait(`!document.querySelector('dialog[open] [data-testid="planning-settings"]')`);
  assert.deepEqual((await requests('PATCH', '/stock-norms/settings/$')).map(row => row.body), [{ cover_days: 10 }]);
  await wait(`document.querySelector('[data-testid="reorder-report"]')?.textContent.includes('buyurtma 10 kunga')`);
  console.log('PASS the order follows a new minimum and a longer cover period');

  // 8. Stock at the end of a day, then the movements of this month, and the empty rows.
  await click('[role="tab"]', 'Qoldiq va harakat');
  await wait(`Boolean(document.querySelector('[data-testid="balance-table"]'))`);
  assert.equal(await browser.evaluate('location.search'), '?tahlil=qoldiq');
  assert.deepEqual(await asked('balance'), { currency: 'UZS', date_from: today, date_to: today });
  assert.equal(await rows('balance-table'), data.balance_day.rows.length);
  await click('button[role="radio"]', 'Davr harakati');
  const month = presetRange('month', today);
  await waitAsked('balance', { currency: 'UZS', date_from: month.dateFrom, date_to: month.dateTo });
  await settled();
  const headers = await browser.evaluate(`[...document.querySelectorAll('[data-testid="balance-table"] thead th')].map(node => node.textContent)`);
  // The sample month has a write-off but no returns, corrections or transfers: those columns are
  // left out on screen and named under the table, so the table fits a 1440 px screen.
  const rare = [['customer_returns', 'Mijoz qaytardi'], ['supplier_returns', 'Ta’minotchiga'], ['write_offs', 'Hisobdan chiq.'], ['adjustments', 'Tuzatish'], ['transfers', 'Do‘konlararo']];
  const quiet = rare.filter(([key]) => data.balance_period.rows.every(row => !Number(row[key]))).map(([, label]) => label);
  assert.deepEqual(quiet, ['Mijoz qaytardi', 'Ta’minotchiga', 'Tuzatish', 'Do‘konlararo']);
  assert.deepEqual(headers.slice(0, 5), ['Tovar', 'Davr boshida', 'Kirim', 'Sotildi', 'Hisobdan chiq.']);
  assert.ok(headers.includes('Davr oxirida') && headers.includes('Sotuv narxida'));
  assert.ok(quiet.every(label => !headers.includes(label)));
  assert.match(await text('[data-testid="balance-quiet-columns"]'), /ko‘rsatilmadi: Mijoz qaytardi, Ta’minotchiga, Tuzatish, Do‘konlararo, To‘plam\. Excel faylida hammasi bor/);
  await fitsScreen('balance-table');
  // No kilograms came in this month, so the card names only what moved.
  assert.match(await text('[data-testid="balance-report"]'), /Kirim: 782 dona · sotildi: 474 dona, 46,5 kg/);
  await screenshot('04-qoldiq-va-harakat.png');
  await tick('Qoldig‘i ham, harakati ham yo‘q');
  await waitAsked('balance', { currency: 'UZS', date_from: month.dateFrom, date_to: month.dateTo, zero: '1' });
  await tick('Qoldig‘i ham, harakati ham yo‘q');
  console.log('PASS stock on a day and the movements of a period');

  // 9. ABC by revenue; the C card shows only the C goods.
  await click('[role="tab"]', 'ABC tahlil');
  await wait(`Boolean(document.querySelector('[data-testid="abc-table"]'))`);
  assert.deepEqual(await asked('abc'), { currency: 'UZS', date_to: today });
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="abc-report"] [role="radio"][aria-checked="true"]')?.textContent`), 'Savdo bo‘yicha');
  assert.equal(await rows('abc-table'), data.abc.rows.length);
  await browser.evaluate(`[...document.querySelectorAll('[data-testid="abc-report"] button[aria-pressed]')].find(node => node.textContent.includes('C sinf')).click()`);
  await wait(`document.querySelectorAll('[data-testid="abc-table"] tbody tr').length === ${data.abc.rows.filter(row => row.class_revenue === 'C').length}`);
  assert.match(await text('[data-testid="abc-panel"]'), /Faqat C sinf/);
  await fitsScreen('abc-table');
  await screenshot('05-abc-tahlil.png');
  await click('[data-testid="abc-report"] button[role="radio"]', 'Soni bo‘yicha');
  await wait(`document.querySelectorAll('[data-testid="abc-table"] tbody tr').length === ${data.abc.rows.filter(row => row.class_quantity === 'C').length}`);
  console.log('PASS ABC by revenue and by quantity, with a class filter');

  // 10. Out-of-stock days of the last 30 days, then 90.
  await click('[role="tab"]', 'Tugab qolgan kunlar');
  await wait(`Boolean(document.querySelector('[data-testid="oos-table"]'))`);
  const days30 = presetRange('days30', today);
  assert.deepEqual(await asked('oos'), { currency: 'UZS', date_from: days30.dateFrom, date_to: days30.dateTo });
  assert.deepEqual(await names('oos-table'), ['Kungaboqar yog‘i 1 l', 'Shakar', 'Tuxum']);
  assert.match(await rowText('oos-table', 'Kungaboqar yog‘i 1 l'), /19 kunbor edi: 11 kun.*53,5 dona1 285 080240 953Tugagan/);
  assert.match(await text('[data-testid="oos-report"]'), /Yo‘qotilgan savdo1 688 333 UZS/);
  await fitsScreen('oos-table');
  await screenshot('06-tugab-qolgan-kunlar.png');
  await click('[data-testid="date-range-filter"] button', '90 kun');
  const days90 = presetRange('days90', today);
  await waitAsked('oos', { currency: 'UZS', date_from: days90.dateFrom, date_to: days90.dateTo });
  console.log('PASS out-of-stock days with the lost sales, over 30 and 90 days');

  // 11. Goods that do not sell: 30 days and more, then 60.
  await click('[role="tab"]', 'Sotilmayotgan');
  await wait(`Boolean(document.querySelector('[data-testid="unsold-table"]'))`);
  assert.deepEqual(await asked('unsold'), { currency: 'UZS', days: '30' });
  assert.deepEqual(await names('unsold-table'), ['Gugurt', 'Kir sovun', 'Tish pastasi']);
  assert.match(await rowText('unsold-table', 'Gugurt'), /Hech sotilmagan.*50 kun/);
  await click('button[role="radio"]', '60+ kun');
  await waitAsked('unsold', { currency: 'UZS', days: '60' });
  await wait(`document.querySelectorAll('[data-testid="unsold-table"] tbody tr').length === 2`);
  await fitsScreen('unsold-table');
  await screenshot('07-sotilmayotgan-tovarlar.png');
  console.log('PASS unsold goods with the last sale, intake and count');

  // 12. Category, search and currency narrow what is asked.
  await click('[role="tab"]', 'Buyurtma tavsiyasi');
  await wait(`Boolean(document.querySelector('[data-testid="reorder-table"]'))`);
  const drinks = data.categories.find(row => row.name === 'Ichimliklar');
  await browser.evaluate(`document.querySelector('[aria-haspopup="listbox"][aria-label="Kategoriya"]').click()`);
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.trim() === 'Ichimliklar')`);
  await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === 'Ichimliklar').click()`);
  await waitAsked('reorder', { currency: 'UZS', category: String(drinks.id) });
  await settled();
  assert.deepEqual(await names('reorder-table'), ['Choy 100 g', 'Olma sharbati 1 l']);
  await browser.evaluate(`document.querySelector('[aria-haspopup="listbox"][aria-label="Kategoriya"]').click()`);
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.trim() === 'Barcha kategoriyalar')`);
  await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === 'Barcha kategoriyalar').click()`);
  await setValue('input[aria-label="Tovar qidirish"]', 'sut');
  await waitAsked('reorder', { currency: 'UZS', search: 'sut' });
  await settled();
  assert.deepEqual(await names('reorder-table'), ['Sut 1 l']);
  await setValue('input[aria-label="Tovar qidirish"]', '');
  await click('button[role="radio"]', 'USD');
  await waitAsked('reorder', { currency: 'USD' });
  await settled();
  assert.match(await text('[data-testid="reorder-table"]'), /Hozir hech narsa buyurtma qilish shart emas/);
  await click('button[role="radio"]', 'UZS');
  await waitAsked('reorder', { currency: 'UZS' });
  await settled();
  console.log('PASS category, search and currency narrow the list');

  // 13. A phone: the filters stack, the table scrolls inside its card, the page does not.
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await delay(300);
  const fits = await browser.evaluate(`(() => {
    const table = document.querySelector('[data-testid="reorder-table"]').closest('.table-responsive');
    return { page: document.documentElement.scrollWidth <= innerWidth + 1, scrolls: table.scrollWidth > table.clientWidth };
  })()`);
  assert.deepEqual(fits, { page: true, scrolls: true });
  await screenshot('08-telefon.png', { width: 390, height: 844 });
  await screenshot('09-telefon-jadval.png', { width: 390, height: 844, view: '[data-testid="reorder-table"]' });
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('PASS on a phone the table scrolls inside its card');

  // 14. A storekeeper: quantities only, no suppliers, one draft for everything to order.
  await browser.evaluate(`sessionStorage.setItem('stockAnalysisQA.keeper', '1')`);
  await browser.call('Page.navigate', { url: `${base}/inventory/analysis` });
  await wait(`Boolean(document.querySelector('[data-testid="reorder-table"]'))`);
  assert.equal(await browser.evaluate('stockAnalysisQA.keeper'), true);
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="reorder-group"]').length`), 0);
  const keeperText = await text('[data-testid="reorder-report"]');
  assert.doesNotMatch(keeperText, /Buyurtma summasi|UZS/);
  assert.equal(await rows('reorder-table'), data.reorder_keeper.rows.length);
  await click('[data-testid="reorder-report"] button', 'Kirim qoralamasi');
  await wait(`Boolean(document.querySelector('dialog[open]')?.textContent.includes('Qoralama yaratish'))`);
  assert.deepEqual(await asked('reorder'), { currency: 'UZS' });
  await click('dialog[open] button', 'Qoralama yaratish');
  await wait(`stockAnalysisQA.requests.some(row => row.method === 'POST' && row.path === '/api/v1/inventory/documents/')`);
  const [keeperDraft] = await requests('POST', '^/api/v1/inventory/documents/$');
  assert.equal('supplier_id' in keeperDraft.body, false);
  assert.equal(keeperDraft.body.note, draftNote({}, today));
  assert.deepEqual(keeperDraft.body.lines, draftLines(data.reorder_keeper.rows.filter(row => Number(row.order) > 0)));
  assert.ok(keeperDraft.body.lines.every(line => !('cost_price' in line)));
  await wait(`location.pathname === '/inventory/documents/${data.draft.id}'`);
  await browser.call('Page.navigate', { url: `${base}/inventory/analysis?tahlil=muzlagan` });
  await wait(`Boolean(document.querySelector('[data-testid="frozen-table"]'))`);
  assert.deepEqual(await names('frozen-table'), ['Gugurt', 'Kir sovun', 'Tish pastasi', 'Shakar', 'Mineral suv 1,5 l', 'Guruch', 'Choy 100 g']);
  assert.doesNotMatch(await text('[data-testid="frozen-report"]'), /Muzlagan mablag‘\d|UZS/);
  console.log('PASS a storekeeper sees quantities only and drafts one intake without prices or suppliers');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
