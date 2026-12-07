// Bundles (F-12) in a real browser against a synthetic API: the recipe of a product the shop
// makes itself, how many it could make, assembling it and taking it apart with warehouse
// documents, and what happens when the recipe changes while a draft is waiting. The point of
// every step is that nothing is lost: the shop's stock is worth the same before and after.
// Set BUNDLE_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installBundleFixture } from './browser/bundleFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.BUNDLE_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installBundleFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n'
      + JSON.stringify(await browser.evaluate('window.bundlesQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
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
    await delay(120);
  };
  const screenshot = async name => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await delay(180);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const setRole = async role => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`sessionStorage.setItem('bundlesQA.role', ${js(role)})`);
  };
  const openBundles = async () => {
    await browser.call('Page.navigate', { url: `${base}/catalog/bundles` });
    await wait(`Boolean(document.querySelector('[data-testid="bundles-page"]'))`);
  };
  // The product list answers a mousedown, not a click (a scanner must not lose focus).
  const search = async (label, name) => {
    await type(label, name);
    await wait(`${live('[role="option"]')}.some(node => node.textContent.includes(${js(name)}))`);
    await browser.evaluate(`(() => {
      const node = ${live('[role="option"]')}.filter(item => item.textContent.includes(${js(name)})).at(-1);
      if (!node) throw Error('Missing result: ' + ${js(name)});
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    })()`);
    await delay(200);
  };
  const stock = id => browser.evaluate(`JSON.parse(sessionStorage.getItem('bundlesQA.stock') || '{"61":"100.000","62":"100.000","63":"0.000","64":"0.000"}')[${id}]`);
  const costs = () => browser.evaluate(`JSON.parse(sessionStorage.getItem('bundlesQA.costs') || '{"61":"2000.00","62":"5000.00"}')`);
  const stockValue = async () => {
    const all = await browser.evaluate(`JSON.stringify([JSON.parse(sessionStorage.getItem('bundlesQA.stock') || '{"61":"100.000","62":"100.000","63":"0.000","64":"0.000"}'), JSON.parse(sessionStorage.getItem('bundlesQA.costs') || '{"61":"2000.00","62":"5000.00"}')])`);
    const [held, cost] = JSON.parse(all);
    return Object.keys(held).reduce((sum, id) => sum + (cost[id] == null ? 0 : Math.round(Number(held[id]) * Number(cost[id]) * 100)), 0);
  };

  // 1. The list: a bundle's recipe reads as a sentence, and the shortest component says how
  //    many could be made right now.
  await setRole('owner');
  await openBundles();
  await wait(`Boolean(document.querySelector('[data-testid="bundle-1"]'))`);
  assert.equal(await text('[data-testid="bundle-recipe-1"]'), '2 dona Choy 100 g + 4 dona Piyola');
  // 100 tea makes 50, 100 cups make 25.
  assert.equal(await text('[data-testid="bundle-buildable-1"]'), '25 ta');
  assert.equal(await text('[data-testid="bundle-cost-1"]'), '24 000 UZS');
  await screenshot('01-toplamlar-royxati.png');
  console.log('PASS the list shows what a bundle is made of, how many can be made and what one costs');

  // 2. A new recipe: the form adds components, counts the cost as they land, and refuses a
  //    bundle inside a bundle.
  await click('button', 'Yangi to‘plam');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await search('Tovar qidirish', 'Katta sovg‘a');
  await wait(`Boolean(document.querySelector('[data-testid="bundle-recipe-form"]'))`);
  await search('Tovar qidirish', 'Sovg‘a to‘plami');
  await click('button', 'Saqlash');
  await wait(`${plain(`document.querySelector('[data-testid="bundle-recipe-form"]')?.innerText`)}.includes('to‘plam ichiga to‘plam')`);
  console.log('PASS a bundle inside a bundle is refused, with the reason on the form');

  // The same form, with real components, saves and appears in the list.
  await click('button', 'Sovg‘a to‘plami qatorini o‘chirish');
  await search('Tovar qidirish', 'Choy 100 g');
  await type('Choy 100 g: bitta to‘plamga miqdor', '3');
  await search('Tovar qidirish', 'Piyola');
  await type('Piyola: bitta to‘plamga miqdor', '6');
  await wait(`document.querySelector('[data-testid="bundle-form-cost"]')?.textContent.includes('36')`);
  assert.equal(await text('[data-testid="bundle-form-buildable"]'), '16');
  await screenshot('02-tarkib-formasi.png');
  await click('button', 'Saqlash');
  await wait(`Boolean(document.querySelector('[data-testid="bundle-2"]'))`);
  assert.equal(await text('[data-testid="bundle-recipe-2"]'), '3 dona Choy 100 g + 6 dona Piyola');
  console.log('PASS a new recipe is saved, and its cost and count follow the components');

  // 3. Assembling: the components leave, the bundle arrives, and the shop's stock is worth the
  //    same afterwards.
  const valueBefore = await stockValue();
  await click('a', 'Yig‘ish');
  await wait(`Boolean(document.querySelector('[data-testid="document-editor"]'))`);
  assert.match(await text('[data-testid="document-editor"]'), /To‘plamni tanlang va nechta yig‘ilishini yozing/);
  await search('Tovar qidirish', 'Sovg‘a to‘plami');
  await type('Sovg‘a to‘plami: miqdor', '10');
  await click('button', 'Qoralamani saqlash');
  await wait(`Boolean(document.querySelector('[data-testid="bundle-components"]'))`);
  // The draft already shows what completing would move, and moves nothing yet.
  assert.match(await text('[data-testid="bundle-components"]'), /Choy 100 g 20 dona bittasiga 2 100 dona/);
  assert.equal(await stock(61), '100.000');
  await screenshot('03-yigish-qoralamasi.png');

  await click('button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  assert.match(await text('dialog[open]'), /Do‘kon mulki kamaymaydi/);
  await click('dialog[open] button', 'Yakunlash');
  await wait(`${plain('document.body.textContent')}.includes('TY-00001 yakunlandi')`);
  assert.equal(await stock(61), '80.000');
  assert.equal(await stock(62), '60.000');
  assert.equal(await stock(63), '10.000');
  // 20 × 2 000 + 40 × 5 000 = 240 000, so a bundle is worth 24 000 and nothing is lost.
  assert.equal((await costs())['63'], '24000.00');
  assert.equal(await stockValue(), valueBefore);
  assert.equal(await text('[data-testid="document-cost-total"]'), '240 000 UZS');
  assert.equal(await text('[data-testid="bundle-total"]'), '240 000 UZS');
  await screenshot('04-yigish-yakunlandi.png');
  console.log('PASS assembling moves the components value into the bundle and loses nothing');

  // 4. Taking it apart gives the value back, split by what each component is worth.
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/new/disassemble` });
  await wait(`Boolean(document.querySelector('[data-testid="document-editor"]'))`);
  await search('Tovar qidirish', 'Sovg‘a to‘plami');
  await type('Sovg‘a to‘plami: miqdor', '4');
  await click('button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Yakunlash');
  await wait(`${plain('document.body.textContent')}.includes('TA-00001 yakunlandi')`);
  assert.equal(await stock(63), '6.000');
  assert.equal(await stock(61), '88.000');
  assert.equal(await stock(62), '76.000');
  // 4 bundles were worth 96 000; the parts get it back in proportion to their own cost.
  assert.match(await text('[data-testid="bundle-components"]'), /Choy 100 g 8 dona/);
  assert.equal(await text('[data-testid="bundle-total"]'), '96 000 UZS');
  assert.equal(await stockValue(), valueBefore);
  await screenshot('05-ajratish-yakunlandi.png');
  console.log('PASS taking a bundle apart gives its value back to the components, to the last tiyin');

  // 5. A recipe changed while a draft waited: completing is refused, the new contents are shown,
  //    and saving the draft again is what lets it through.
  await browser.call('Page.navigate', { url: `${base}/inventory/documents/new/assemble` });
  await wait(`Boolean(document.querySelector('[data-testid="document-editor"]'))`);
  await search('Tovar qidirish', 'Sovg‘a to‘plami');
  await type('Sovg‘a to‘plami: miqdor', '2');
  await click('button', 'Qoralamani saqlash');
  await wait(`Boolean(document.querySelector('[data-testid="bundle-components"]'))`);
  const draftUrl = await browser.evaluate('location.pathname');

  await openBundles();
  await wait(`Boolean(document.querySelector('[data-testid="bundle-1"]'))`);
  await click('[data-testid="bundle-1"] button', 'Tarkibni tahrirlash');
  await wait(`Boolean(document.querySelector('[data-testid="bundle-recipe-form"]'))`);
  await type('Choy 100 g: bitta to‘plamga miqdor', '3');
  await click('button', 'Saqlash');
  await wait(`${plain('document.body.textContent')}.includes('tarkibi saqlandi')`);

  await browser.call('Page.navigate', { url: `${base}${draftUrl}` });
  await wait(`Boolean(document.querySelector('[data-testid="bundle-changed"]'))`);
  assert.match(await text('[data-testid="bundle-changed"]'), /tarkibi bu qoralama tuzilgandan keyin o‘zgargan/);
  assert.match(await text('[data-testid="bundle-components"]'), /Choy 100 g 6 dona/);
  const teaBefore = await stock(61);
  await click('button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Yakunlash');
  await wait(`${plain('document.body.textContent')}.includes('tarkib o‘zgargan')`);
  assert.equal(await stock(61), teaBefore, 'nothing moved while the recipe was out of date');
  await screenshot('06-tarkib-ozgardi.png');

  await click('button', 'Qoralamani saqlash');
  await wait(`!document.querySelector('[data-testid="bundle-changed"]')`);
  await click('button', 'Yakunlash');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Yakunlash');
  await wait(`${plain('document.body.textContent')}.includes('TY-00002 yakunlandi')`);
  assert.equal(await stock(61), '82.000');
  console.log('PASS a changed recipe stops an old draft until it is looked at, then lets it through');

  // 6. A completed document keeps what moved, even after the recipe changes again.
  const doneUrl = await browser.evaluate('location.pathname');
  await openBundles();
  await click('[data-testid="bundle-1"] button', 'Tarkibni tahrirlash');
  await wait(`Boolean(document.querySelector('[data-testid="bundle-recipe-form"]'))`);
  await type('Choy 100 g: bitta to‘plamga miqdor', '9');
  await click('button', 'Saqlash');
  await wait(`${plain('document.body.textContent')}.includes('tarkibi saqlandi')`);
  await browser.call('Page.navigate', { url: `${base}${doneUrl}` });
  await wait(`Boolean(document.querySelector('[data-testid="bundle-components"]'))`);
  assert.match(await text('[data-testid="bundle-components"]'), /Choy 100 g 6 dona/);
  assert.equal(await exists('[data-testid="bundle-changed"]'), false);
  console.log('PASS a completed document still shows what actually moved');

  // 7. A stopped recipe cannot be assembled, and a recipe a document used is stopped, not deleted.
  await openBundles();
  await click('[data-testid="bundle-1"] button', 'To‘xtatish');
  await wait(`${plain(`document.querySelector('[data-testid="bundle-1"]')?.innerText`)}.includes('To‘xtatilgan')`);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-testid="bundle-1"] a')].some(node => node.textContent.includes('Yig‘ish'))`), false);
  await click('[data-testid="bundle-1"] button', 'O‘chirish');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Ha, o‘chirish');
  await wait(`${plain('document.body.textContent')}.includes('hujjatlarda ishlatilgan')`);
  assert.ok(await exists('[data-testid="bundle-1"]'));
  // The one no document used can go.
  await click('[data-testid="bundle-2"] button', 'O‘chirish');
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  await click('dialog[open] button', 'Ha, o‘chirish');
  await wait(`!document.querySelector('[data-testid="bundle-2"]')`);
  console.log('PASS a stopped recipe is not assembled, and one a document used is kept');

  // 8. A worker without "Mahsulotni tahrirlash" reads the bundles but does not change them.
  await setRole('reader');
  await openBundles();
  await wait(`Boolean(document.querySelector('[data-testid="bundle-1"]'))`);
  assert.equal(await exists('button[class*="btn-primary"]'), false, 'no "Yangi to‘plam" button for a reader');
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-testid="bundle-1"] button')].map(node => node.textContent.trim()).join('|')`), '');
  await screenshot('07-faqat-korish.png');
  console.log('PASS a reader sees the bundles and no button that would change them');

  // 9. Without the cost permission the components and quantities still show, the money does not.
  await setRole('nocost');
  await browser.evaluate(`sessionStorage.setItem('bundlesQA.role', 'nocost')`);
  await openBundles();
  await wait(`Boolean(document.querySelector('[data-testid="bundle-1"]'))`);
  assert.equal(await exists('[data-testid="bundle-cost-1"]'), false);
  assert.equal(await text('[data-testid="bundle-recipe-1"]'), '9 dona Choy 100 g + 4 dona Piyola');
  console.log('PASS without the cost permission a bundle still says what it is made of');

  console.log('\nBundles: every step passed.');
} finally {
  await browser?.close?.();
  await server?.close?.();
}
