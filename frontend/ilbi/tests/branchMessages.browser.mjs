// Each shop (branch) sends its own messages to its own Telegram group, in a real browser against a
// synthetic API: the till no longer reports a cart cleared without payment; the Telegram tab names
// the shop whose group it sets, warns when another shop uses the same group, and saves where this
// shop's sale and debt messages go, with hints when that would reach no one. Set
// BRANCH_MESSAGE_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installBranchMessageFixture } from './browser/branchMessageFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.BRANCH_MESSAGE_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installBranchMessageFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.branchQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ')`;
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const screenshot = async (name) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const cartLength = `JSON.parse(localStorage.getItem('ilbi_account_draft:41:7:pos_cart') || '[]').length`;
  const product = name => browser.evaluate(`(() => {
    const card = [...document.querySelectorAll('.glass-card.interactive')].find(node => node.textContent.includes(${js(name)}));
    if (!card) throw Error('Missing product ' + ${js(name)});
    card.click();
  })()`);
  const card = `document.querySelector('[data-testid="message-target-settings"]')`;
  const cardText = plain(`${card}?.textContent`);
  const checked = () => browser.evaluate(`[...${card}.querySelectorAll('[role="radiogroup"]')].map(group => group.querySelector('[aria-checked="true"]')?.textContent.trim())`);
  const pick = (group, label) => browser.evaluate(`(() => {
    const radios = [...${card}.querySelectorAll('[role="radiogroup"]')][${group}].querySelectorAll('[role="radio"]');
    const node = [...radios].find(radio => radio.textContent.includes(${js(label)}));
    if (!node) throw Error('Missing radio ' + ${js(label)});
    node.click();
  })()`);
  // The hints under one radio group (0: sale, 1: debt).
  const hintsOf = group => browser.evaluate(`[...[...${card}.querySelectorAll('[role="radiogroup"]')][${group}].parentElement.children].slice(2).map(node => node.textContent.trim())`);
  const cartReports = () => browser.evaluate(`branchQA.requests.filter(row => row.path === '/api/v1/sales/cart-alerts/').length`);

  await browser.call('Page.navigate', { url: `${base}/login` });
  await wait(`document.readyState === 'complete'`);
  await browser.evaluate(`(() => { Object.keys(localStorage).filter(key => key.startsWith('ilbi_account_draft:41:7:') || key.startsWith('ilbi_checkout:')).forEach(key => localStorage.removeItem(key)); sessionStorage.clear(); })()`);

  // 1. The till: clearing the cart, or emptying it line by line, reports nothing anywhere.
  await browser.call('Page.navigate', { url: `${base}/pos` });
  await wait(`document.querySelectorAll('.glass-card.interactive').length === 2`);
  await product('Qoralama mahsuloti');
  await product('Choy 100 g');
  await wait(`${cartLength} === 2`);
  await click('button', 'Tozalash');
  await wait(`(${plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`)}).includes('Savatdagi barcha tovarlarni')`);
  const question = await browser.evaluate(plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`));
  assert.equal(question.includes('jurnal'), false, 'The question no longer speaks of a journal');
  await screenshot('01-kassa-savatni-tozalash.png');
  await click('dialog[open] button', 'Ha, tozalash');
  await wait(`${cartLength} === 0`);
  await product('Choy 100 g');
  await wait(`${cartLength} === 1`);
  await browser.evaluate(`document.querySelector('button[title="Savatdan o‘chirish"]').click()`);
  await wait(`${cartLength} === 0`);
  await delay(300);
  assert.equal(await cartReports(), 0, 'No cleared-cart report is sent');
  assert.equal(await browser.evaluate(`Object.keys(localStorage).some(key => key.includes('pos_cart_watch') || key.includes('pos_cart_alerts'))`), false);
  console.log('PASS the till no longer reports a cart cleared without payment');

  // 2. The Telegram tab: this shop's group, a warning that another shop uses it, and where its
  // sale and debt messages go.
  await browser.call('Page.navigate', { url: `${base}/services` });
  await wait(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Telegram va bildirishnomalar'))`);
  await click('button', 'Telegram va bildirishnomalar');
  await wait(`Boolean(${card}?.querySelector('[role="radio"]'))`);
  const page = await browser.evaluate(plain('document.body.textContent'));
  assert.match(page, /«Birinchi do‘kon» do‘konining Telegram guruhi/);
  assert.match(page, /Har bir filialning\s+o‘z guruhi bo‘lishi mumkin/);
  assert.equal(page.includes('To‘lovsiz tozalangan savat'), false, 'The cleared-cart section is gone');
  await browser.evaluate(`document.querySelector('[data-search-anchor="services-telegram"]').scrollIntoView({ block: 'start' })`);
  await screenshot('02-sozlama-dokon-guruhi.png');
  assert.deepEqual((await checked()).map(row => row.startsWith('Ikkalasiga ham')), [true, true]);
  let text = await browser.evaluate(cardText);
  assert.match(text, /Bu guruh «Ikkinchi do‘kon» do‘konida ham ulangan/);
  assert.match(text, /Nasiya ogohlantirishlari hozir o‘chiq/);
  assert.match(text, /@ilbi_bot bilan bog‘lanmagan/, 'The owner is not linked: "both" cannot reach the private chat');
  await browser.evaluate(`${card}.scrollIntoView({ block: 'center' })`);
  await screenshot('03-sozlama-savdo-va-nasiya-xabarlari.png');

  await pick(0, 'Faqat Guruh');
  await pick(1, 'Faqat Shaxsiy');
  await wait(`!${card}.querySelector('button.btn-primary').disabled`);
  await click('[data-testid="message-target-settings"] button', 'Xabarlar manzilini saqlash');
  await wait(`branchQA.targets.sale_message_target === 'group'`);
  const patches = await browser.evaluate(`branchQA.requests.filter(row => row.path === '/api/v1/sales/pos-settings/' && row.method === 'PATCH').map(row => row.body)`);
  assert.deepEqual(patches, [{ sale_message_target: 'group', debt_message_target: 'personal' }]);
  await wait(`${card}.querySelector('button.btn-primary')?.disabled === true`);
  assert.deepEqual(await hintsOf(0), [], '"Only the group" reaches the saved group');
  assert.match((await hintsOf(1))[0], /hozir o‘chiq/);
  console.log('PASS each shop chooses where its sale and debt messages go');

  // 3. Turning debt warnings on with the shop's own save: the card reads the shop again.
  await click('label', 'Nasiya ogohlantirishlari');
  await click('button', 'Telegram Sozlamalarini Saqlash');
  await wait(`branchQA.tenantPatches.length === 1`);
  assert.equal((await browser.evaluate('branchQA.tenantPatches'))[0].notify_on_debt, true);
  await wait(`!(${cardText}).includes('Nasiya ogohlantirishlari hozir o‘chiq')`);
  assert.match((await hintsOf(1))[0], /@ilbi_bot bilan bog‘lanmagan/, 'Now on, "only personal" needs the bot link');
  // Another group ID for this shop: the shared-group warning goes away.
  await browser.evaluate(`(() => {
    const input = document.getElementById('services-telegram-group-id');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '-1009876543210');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click('button', 'Telegram Sozlamalarini Saqlash');
  await wait(`branchQA.tenantPatches.length === 2`);
  await wait(`!(${cardText}).includes('do‘konida ham ulangan')`);
  const chosen = await checked();
  assert.match(chosen[0], /^Faqat Guruh/);
  assert.match(chosen[1], /^Faqat Shaxsiy/);
  await browser.evaluate(`${card}.scrollIntoView({ block: 'center' })`);
  await screenshot('04-sozlama-saqlangan.png');
  console.log('PASS the card follows the shop’s own saved group and switches');

  assert.equal(await cartReports(), 0);
  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('branch messages: no cleared-cart report, per-shop group, sale and debt targets work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
