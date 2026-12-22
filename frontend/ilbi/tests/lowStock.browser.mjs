// A category's «Eng kam qoldiq», in a real browser against a synthetic API: the owner types it on
// the new-category form (or leaves it empty), changes and clears it on the edit form, and goods at
// the limit stand out in red in Savdo, Katalog and Ombor while they still sell. The dashboard card
// and the low-stock notification open the shortage list. Set LOW_STOCK_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';

function installLowStockShop() {
  const previous = window.fetch;
  window.stockQA = { created: [], updated: [] };
  const categories = [
    { id: 1, name: 'Ichimliklar', kod: '', currency: 'UZS', parent: null, is_active: true, min_quantity: '10' },
    { id: 2, name: 'Sharbatlar', kod: '', currency: 'UZS', parent: 1, is_active: true, min_quantity: null },
    { id: 3, name: 'Non mahsulotlari', kod: '', currency: 'UZS', parent: null, is_active: true, min_quantity: null },
  ];
  const goods = [
    [51, 'Coca-Cola 1.5 l', 1, '10.000', '10'], [52, 'Fanta 1 l', 1, '46.000', '10'], [53, 'Olma sharbati', 2, '3.000', '10'],
    [54, 'Pepsi 0.5 l', 1, '0.000', '10'], [55, 'Oq non', 3, '2.000', null], [56, 'Patir', 3, '31.000', null],
  ].map(([id, name, category, stock, limit]) => ({
    id, product: id, product_name: name, name: 'Standart', category_id: category,
    category_name: categories.find(row => row.id === category).name, stock_quantity: stock, min_quantity: limit,
    price_recommended: '12000.00', price_min: '0.00', price_partner: '11000.00', currency: 'UZS', unit: 'dona',
    barcode: `47800000000${id}`, sku: `S-${id}`, images: [], gallery_images: [], expired_batches: [], is_active: true, card: null, scale_quantity: null,
  }));
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin), path = url.pathname, method = options.method || 'GET';
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const list = rows => json(url.searchParams.get('page') ? { count: rows.length, next: null, previous: null, results: rows } : rows);
    if (path === '/api/v1/catalog/categories/' && method === 'POST') {
      const body = JSON.parse(options.body);
      stockQA.created.push(body);
      categories.push({ id: 10 + categories.length, kod: '', parent: body.parent_id || null, is_active: true, ...body });
      return json(categories.at(-1), 201);
    }
    const category = path.match(/^\/api\/v1\/catalog\/categories\/(\d+)\/$/);
    if (category && method === 'PATCH') {
      const body = JSON.parse(options.body), row = categories.find(item => item.id === Number(category[1]));
      stockQA.updated.push({ id: row.id, min_quantity: body.min_quantity });
      row.min_quantity = body.min_quantity;
      return json(row);
    }
    if (path === '/api/v1/catalog/categories/') return list(categories.map(row => ({ ...row })));
    if (path.startsWith('/api/v1/catalog/variants/')) return list(goods);
    if (path === '/api/v1/inventory/stock/') return list(goods.map(row => ({ ...row, product_variant: row.id, quantity: row.stock_quantity, variant_name: row.name, last_cost_price: '9000.00', supplier: '' })));
    if (path === '/api/v1/inventory/deficits/') return json([
      { id: 53, product_variant_id: 53, product_id: 53, product_name: 'Olma sharbati', variant_name: 'Standart', full_name: 'Olma sharbati', barcode: '4780000000053', category_name: 'Sharbatlar', unit: 'dona', total_sold_last_month: 1, current_stock: 3, threshold_stock: 10, min_quantity: 10, rule: 'category', status: 'critical', status_label: 'Kam qolgan (3 dona, kategoriya chegarasi 10)' },
      { id: 51, product_variant_id: 51, product_id: 51, product_name: 'Coca-Cola 1.5 l', variant_name: 'Standart', full_name: 'Coca-Cola 1.5 l', barcode: '4780000000051', category_name: 'Ichimliklar', unit: 'dona', total_sold_last_month: 24, current_stock: 10, threshold_stock: 10, min_quantity: 10, rule: 'category', status: 'critical', status_label: 'Kam qolgan (10 dona, kategoriya chegarasi 10)' },
    ]);
    if (path === '/api/v1/workspace/overview/') return json({ low_stock_count: 2, recent_sales: [] });
    if (path.startsWith('/api/v1/workspace/') || path.startsWith('/api/v1/analytics/') || path.startsWith('/api/v1/sales/')) return json({ results: [], count: 0 });
    return previous(input, options);
  };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.LOW_STOCK_SHOTS;
const js = value => JSON.stringify(value);
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 950 });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  };
  const shot = async name => {
    if (!shots) return;
    await delay(500);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const open = async path => { await browser.call('Page.navigate', { url: base + path }); };
  const type = (id, value) => browser.evaluate(`(() => {
    const input = document.getElementById(${js(id)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  const submit = id => browser.evaluate(`document.getElementById(${js(id)}).form.requestSubmit()`);
  const edit = name => browser.evaluate(`(() => {
    const button = [...document.querySelectorAll('button[title$="ategoriyani tahrirlash"]')]
      .find(node => node.parentElement.parentElement.textContent.includes(${js(name)}));
    button.click();
    return true;
  })()`);
  // Dialogs stay in the page while closed, so a field counts only inside an open one.
  const inDialog = id => `Boolean(document.getElementById(${js(id)})?.closest('dialog')?.open)`;
  const hint = id => browser.evaluate(`document.getElementById(${js(id + '-hint')}).textContent`);
  // The names of the goods whose card or row is marked, in screen order.
  const marked = selector => browser.evaluate(`[...document.querySelectorAll(${js(selector)})].map(node =>
    ['Coca-Cola', 'Fanta', 'Olma sharbati', 'Pepsi', 'Oq non', 'Patir'].find(name => node.textContent.includes(name)))`);

  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${js({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installLowStockShop.toString()})()` });

  // Katalog: goods at the limit are red; goods without a limit never are, however few are left.
  await open('/catalog');
  await wait(`document.querySelectorAll('.glass-card.is-low-stock').length === 2`);
  assert.deepEqual(await marked('.glass-card.is-low-stock'), ['Coca-Cola', 'Olma sharbati']);
  assert.equal(await browser.evaluate(`document.querySelectorAll('.low-stock-tag').length`), 2);
  await shot('1-katalog');

  // A new category: the field is optional.
  const openCategories = async () => {
    await browser.evaluate(`document.querySelector('[data-search-anchor="catalog-categories"]').click()`);
    await wait(`document.querySelectorAll('button[title$="ategoriyani tahrirlash"]').length >= 3`);
  };
  const openNew = async () => {
    await openCategories();
    await browser.evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.trim() === 'Yangi Kategoriya').click()`);
    await wait(inDialog('catalog-min-quantity'));
  };
  await openNew();
  assert.match(await hint('catalog-min-quantity'), /qizil bo‘lib ajralib turadi/);
  await type('catalog-name-2', 'Shirinliklar');
  await type('catalog-min-quantity', '15');
  await shot('2-yangi-kategoriya');
  await submit('catalog-min-quantity');
  await wait('stockQA.created.length === 1');
  await wait(`!${inDialog('catalog-min-quantity')}`);
  await openNew();
  assert.equal(await browser.evaluate(`document.getElementById('catalog-min-quantity').value`), '', 'the form starts empty again');
  await type('catalog-name-2', 'Tuzlar');
  await submit('catalog-min-quantity');
  await wait('stockQA.created.length === 2');
  assert.deepEqual(await browser.evaluate('stockQA.created.map(row => [row.name, row.min_quantity])'), [['Shirinliklar', '15'], ['Tuzlar', null]]);
  await wait(`!${inDialog('catalog-min-quantity')}`);

  // Editing: the saved limit is there, a subcategory names its parent's, and an empty field clears it.
  await openCategories();
  await edit('Sharbatlar');
  await wait(inDialog('catalog-min-quantity-2'));
  assert.equal(await browser.evaluate(`document.getElementById('catalog-min-quantity-2').value`), '');
  assert.match(await hint('catalog-min-quantity-2'), /ota kategoriyaning chegarasi \(10\)/);
  await edit('Ichimliklar');
  await wait(`document.getElementById('catalog-min-quantity-2')?.value === '10'`);
  await shot('3-kategoriya-tahriri');
  await type('catalog-min-quantity-2', '');
  await submit('catalog-min-quantity-2');
  await wait('stockQA.updated.length === 1');
  assert.deepEqual(await browser.evaluate('stockQA.updated'), [{ id: 1, min_quantity: null }]);

  // Savdo: red, and it still goes into the cart.
  await open('/pos');
  await wait(`document.querySelectorAll('.pos-product-card').length === 6`);
  assert.deepEqual(await marked('.pos-product-card.is-low-stock'), ['Coca-Cola', 'Olma sharbati']);
  assert.deepEqual(await marked('.pos-product-card.is-unavailable'), ['Pepsi']);
  await browser.evaluate(`document.querySelector('.pos-product-card.is-low-stock').click()`);
  await wait(`(document.body.textContent.match(/Coca-Cola 1\\.5 l/g) || []).length >= 2`);
  await shot('4-savdo');

  // Ombor, then the shortage list from the dashboard card and from the notification's address.
  await open('/inventory');
  await wait(`document.querySelectorAll('tr.is-low-stock').length === 2`);
  assert.deepEqual(await marked('tr.is-low-stock'), ['Coca-Cola', 'Olma sharbati']);
  await shot('5-ombor');
  await open('/inventory?workspace_action=low_stock');
  await wait(`document.body.textContent.includes('kategoriya chegarasi 10')`);
  assert.ok(await browser.evaluate(`document.body.textContent.includes('5 dan kam')`), 'the list names the rule');
  await shot('6-kamchiliklar');

  assert.deepEqual(browser.errors, [], browser.errors.join('\n'));
  console.log('low stock limits: ok');
} finally {
  await browser?.close();
  await server?.close();
}
