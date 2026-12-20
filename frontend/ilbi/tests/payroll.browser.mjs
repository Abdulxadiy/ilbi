// «Xodimlar oyligi» in a real browser against a synthetic API: the owner sees the month's sheet
// (fixed pay, daily rate and a sales percent counted), cannot close December while November is
// open, gives an advance from the till, writes a fine only with a reason, types worked days,
// sets a new person's pay term, closes November (what is left moves into December) and reads
// the journal. An accountant with the view right sees the sheet without any money buttons; a
// seller sees only «Mening oyligim» with their own pay.
// Set PAYROLL_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installPayrollFixture } from './browser/payrollFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.PAYROLL_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 900, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPayrollFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.payrollQA?.requests.map(row => row.method + " " + row.path + row.query)').catch(() => null)));
  };
  const plain = expression => `(${expression} || '').replace(/[\\u00a0\\u202f]/g, ' ').replace(/\\s+/g, ' ')`;
  const live = selector => `[...document.querySelectorAll(${js(selector)})].filter(node => !node.closest('dialog:not([open])'))`;
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = ${live(selector)}.filter(node => node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const press = label => browser.evaluate(`(() => {
    const node = document.querySelector(${js(`[aria-label="${label}"]`)});
    if (!node) throw Error('Missing button: ' + ${js(label)});
    node.click();
  })()`);
  const has = selector => browser.evaluate(`Boolean(document.querySelector(${js(selector)}))`);
  const text = selector => browser.evaluate(plain(`document.querySelector(${js(selector)})?.textContent`));
  const dialogText = () => browser.evaluate(plain(`[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent`));
  const rowText = name => browser.evaluate(plain(`[...document.querySelectorAll('[data-testid="payroll-row"]')].find(row => row.textContent.includes(${js(name)}))?.textContent`));
  const names = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="payroll-row"] td:first-child strong')].map(node => node.textContent)`);
  const requests = (method, pattern) => browser.evaluate(`payrollQA.requests.filter(row => row.method === ${js(method)} && new RegExp(${js(pattern)}).test(row.path)).map(row => row.body)`);
  const type = async (selector, value) => {
    await browser.evaluate(`${live(selector)}.at(-1).focus()`);
    await browser.evaluate(`${live(selector)}.at(-1).select?.()`);
    await browser.call('Input.insertText', { text: value });
  };
  const setValue = (selector, value) => browser.evaluate(`(() => {
    const node = ${live(selector)}.at(-1);
    Object.getOwnPropertyDescriptor(node.constructor.prototype, 'value').set.call(node, ${js(value)});
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  })()`);
  const pick = async (label, option) => {
    await browser.evaluate(`document.querySelector(${js(`[aria-haspopup="listbox"][aria-label="${label}"]`)}).click()`);
    await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.trim() === ${js(option)})`);
    await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === ${js(option)}).click()`);
  };
  const screenshot = async name => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await delay(150);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };
  const open = async (role, path, ready) => {
    await browser.call('Page.navigate', { url: `${base}/login` });
    await wait(`document.readyState === 'complete'`);
    await browser.evaluate(`(() => { localStorage.clear(); sessionStorage.setItem('payrollQA.role', ${js(role)}); })()`);
    await browser.call('Page.navigate', { url: `${base}${path}` });
    await wait(ready);
  };
  const sheetReady = month => `document.querySelector('[data-testid="payroll-sheet"] [aria-label="Oy"]')?.textContent.includes(${js(month)}) && document.querySelectorAll('[data-testid="payroll-row"]').length > 0`;

  // The owner: December's sheet, counted live; December waits for November.
  await open('owner', '/payroll', sheetReady('Dekabr 2026'));
  assert.ok(await has('a[href="/payroll"]'), 'The menu has «Xodimlar oyligi»');
  assert.equal(await has('a[href="/my-pay"]'), false, 'The owner has no «Mening oyligim»');
  assert.deepEqual(await names(), ['Dilshod Karimov', 'Madina Yusupova'], 'Only people with pay or money this month');
  const dilshod = await rowText('Dilshod Karimov');
  assert.match(dilshod, /oyiga 3 000 000, 2% savdodan UZS/);
  assert.match(dilshod, /belgilangan 3 000 000 UZS \(31\/31 kun\)/);
  assert.match(dilshod, /foiz 476 000 UZS \(23 800 000 UZS dan\)/);
  assert.match(dilshod, /3 476 000 UZS.*2 476 000 UZS/);
  assert.match(await rowText('Madina Yusupova'), /kunbay 2 250 000 UZS.*15.*2 250 000 UZS.*600 000 UZS.*2 850 000 UZS/);
  assert.match(await text('[data-testid="payroll-sheet"]'), /Noyabr 2026 hali yopilmagan, .* Oylar tartib bilan yopiladi: avval o‘sha oyni yoping\./);
  assert.match(await browser.evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.includes('Oyni yopish')).title`), /Avval Noyabr 2026ni yoping/);
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].find(node => node.textContent.includes('Oyni yopish')).disabled`), true);
  await screenshot('01-oylik-varaqasi.png');
  console.log('PASS the sheet counts fixed pay, daily rate and sales percent; December waits for November');

  // An advance from the till: the till shows no name, the sheet shows the money given.
  await press('Dilshod Karimov: pul berish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="payroll-pay-form"]'))`);
  assert.match(await dialogText(), /Dekabr 2026: to‘lanadi 2 476 000 UZS/);
  assert.match(await dialogText(), /xodimning ismi bilan yoziladi: smena hisobotida kimga qancha berilgani ko‘rinadi/);
  await type('dialog[open] [aria-label="Summa"]', '500000');
  await screenshot('02-avans-berish.png');
  await click('dialog[open] button[type="submit"]', 'Yozish');
  await wait(`!document.querySelector('dialog[open]') && (${plain(`[...document.querySelectorAll('[data-testid="payroll-row"]')].find(row => row.textContent.includes('Dilshod'))?.textContent`)}).includes('1 976 000')`);
  const [advance] = await requests('POST', '/employees/51/payments/$');
  assert.equal(advance.kind, 'advance');
  assert.equal(advance.amount, '500000');
  assert.equal(advance.method, 'cash');
  assert.equal(advance.month, '2026-12');
  assert.match(advance.request_key, /^[0-9a-f-]{36}$/);
  console.log('PASS an advance is given from the till and leaves the amount to pay');

  // A fine needs a reason: nothing is sent without one.
  await press('Madina Yusupova: bonus yoki jarima');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="payroll-adjust-form"]'))`);
  await click('dialog[open] [role="radio"]', 'Jarima');
  await type('dialog[open] [aria-label="Summa"]', '30000');
  await click('dialog[open] button[type="submit"]', 'Yozish');
  await wait(`(${plain(`document.querySelector('dialog[open]')?.textContent`)}).includes('Sababini yozing')`);
  assert.equal((await requests('POST', '/adjustments/$')).length, 0);
  await type('dialog[open] textarea[aria-label="Izoh"]', 'Kassa kamomadi');
  await click('dialog[open] button[type="submit"]', 'Yozish');
  await wait(`!document.querySelector('dialog[open]') && (${plain(`[...document.querySelectorAll('[data-testid="payroll-row"]')].find(row => row.textContent.includes('Madina'))?.textContent`)}).includes('−30 000')`);
  const [fine] = await requests('POST', '/employees/52/adjustments/$');
  assert.deepEqual([fine.kind, fine.amount, fine.note], ['fine', '30000', 'Kassa kamomadi']);
  console.log('PASS a fine needs a reason and lowers the pay');

  // Worked days typed by hand: the daily part follows, marked with *.
  await press('Madina Yusupova: ishlagan kunlar');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="payroll-days-form"]'))`);
  assert.match(await dialogText(), /15 kun/);
  await type('dialog[open] [aria-label="Ishlagan kunlar"]', '18');
  await click('dialog[open] button[type="submit"]', 'Saqlash');
  await wait(`!document.querySelector('dialog[open]') && (${plain(`[...document.querySelectorAll('[data-testid="payroll-row"]')].find(row => row.textContent.includes('Madina'))?.textContent`)}).includes('18*')`);
  assert.match(await rowText('Madina Yusupova'), /kunbay 2 700 000 UZS/);
  assert.deepEqual((await requests('POST', '/employees/52/days/$'))[0], { month: '2026-12', days: 18, note: '' });
  console.log('PASS worked days typed by hand change the daily part');

  // A new person's pay term from the 1st of December: fixed pay and a sales percent.
  await click('[role="tab"]', 'Oylik shartlari');
  await wait(`document.querySelectorAll('[data-testid="payroll-person"]').length === 4`);
  assert.match(await text('[data-testid="payroll-terms"]'), /Jasur AliyevOmborchiShart qo‘yilmagan/);
  assert.match(await text('[data-testid="payroll-terms"]'), /Sardor RahimovYuk tashuvchi · 20\.11\.2026 da ketgan/);
  assert.match(await text('[data-testid="payroll-terms"]'), /Dilshod Karimov.*-1 500 000 UZS/, 'Advances of open months already count in the balance');
  await press('Jasur Aliyev: oylik sharti');
  await wait(`(${plain(`document.querySelector('dialog[open]')?.textContent`)}).includes('Hali shart qo‘yilmagan')`);
  await setValue('dialog[open] [aria-label="Qaysi sanadan"]', '2026-12-01');
  await type('dialog[open] [aria-label="Belgilangan oylik"]', '2000000');
  await type('dialog[open] [aria-label="Foiz"]', '1.5');
  await wait(`Boolean(document.querySelector('dialog[open] [role="radiogroup"][aria-label="Foiz nimadan olinadi"]'))`);
  assert.equal(await text('dialog[open] [data-testid="payroll-term-preview"] strong'), 'oyiga 2 000 000, 1.5% savdodan UZS');
  await screenshot('03-oylik-sharti.png');
  await click('dialog[open] button[type="submit"]', 'Shartni saqlash');
  await wait(`!document.querySelector('dialog[open]') && (${plain(`document.querySelector('[data-testid="payroll-terms"]')?.textContent`)}).includes('oyiga 2 000 000, 1.5% savdodan UZS')`);
  const [term] = await requests('POST', '/employees/53/terms/$');
  assert.deepEqual(
    [term.starts_on, term.currency, term.monthly_amount, term.daily_rate, term.percent, term.percent_base],
    ['2026-12-01', 'UZS', '2000000', '0', '1.5', 'sales'],
  );
  console.log('PASS the owner sets a new person\'s pay term from the 1st of December');

  // November: the person who left is paid for the days worked; the month is closed.
  await click('[role="tab"]', 'Oylik varaqasi');
  await wait(sheetReady('Dekabr 2026'));
  assert.ok((await names()).includes('Jasur Aliyev'), 'The new term counts in December');
  await pick('Oy', 'Noyabr 2026');
  await wait(sheetReady('Noyabr 2026') + ` && document.body.textContent.includes('Sardor')`);
  assert.match(await rowText('Sardor Rahimov'), /20\.11\.2026 da ketgan.*belgilangan 1 666 667 UZS \(20\/30 kun\)/);
  assert.match(await rowText('Madina Yusupova'), /\+200 000 UZS.*−50 000 UZS.*450 000 UZS.*3 900 000 UZS/);
  await click('button', 'Oyni yopish');
  await wait(`Boolean(document.querySelector('[role="alertdialog"]'))`);
  assert.match(await text('[role="alertdialog"]'), /Berilmagan pul keyingi oyga “O‘tgan oydan” bo‘lib o‘tadi/);
  await click('[role="alertdialog"] button', 'Oyni yopish');
  await wait(`document.body.textContent.includes('Yopilgan') && document.body.textContent.includes('Qayta ochish')`);
  assert.equal((await requests('POST', '/months/2026-11/close/$')).length, 1);
  assert.equal(await has('[aria-label="Madina Yusupova: bonus yoki jarima"]'), false, 'A closed month takes no bonus or fine');
  assert.ok(await has('[aria-label="Madina Yusupova: pul berish"]'), 'Pay can still be given for a closed month');
  await screenshot('04-noyabr-yopildi.png');
  console.log('PASS November is closed in order; a closed month takes payments only');

  // December now starts from what November left.
  await pick('Oy', 'Dekabr 2026');
  await wait(sheetReady('Dekabr 2026') + ` && !document.body.textContent.includes('hali yopilmagan')`);
  assert.match(await rowText('Dilshod Karimov'), /2 830 000 UZS.*500 000 UZS.*5 806 000 UZS/);
  assert.match(await text('[data-testid="payroll-sheet"]'), /Oyni 31\.12\.2026 dan boshlab yopish mumkin/);
  await press('Dilshod Karimov: tarix');
  await wait(`(${plain(`document.querySelector('dialog[open]')?.textContent`)}).includes('Oylik hisoblandi')`);
  assert.match(await dialogText(), /Hisob-kitob: Dilshod Karimov/);
  assert.match(await dialogText(), /Avans/);
  await browser.evaluate(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await wait(`!document.querySelector('dialog[open]')`);
  console.log('PASS December carries over what November left');

  // The journal: every money row, filtered to payments.
  await click('[role="tab"]', 'Yozuvlar jurnali');
  await wait(`(${plain(`document.querySelector('[data-testid="payroll-journal"]')?.textContent`)}).includes('Kassa kamomadi')`);
  await pick('Yozuv turi', 'Avans va oylik to‘lovlari');
  await wait(`payrollQA.requests.some(row => row.path === '/api/v1/payroll/entries/' && row.query.includes('kind=paid')) && !(${plain(`document.querySelector('[data-testid="payroll-journal"]')?.textContent`)}).includes('Kassa kamomadi')`);
  await screenshot('05-yozuvlar-jurnali.png');
  console.log('PASS the journal lists the money rows and filters payments');

  // An accountant with the view right: the sheet without money buttons, terms read-only.
  await open('accountant', '/payroll', sheetReady('Dekabr 2026'));
  for (const label of ['Dilshod Karimov: pul berish', 'Dilshod Karimov: bonus yoki jarima', 'Dilshod Karimov: tuzatish']) {
    assert.equal(await has(`[aria-label="${label}"]`), false, label);
  }
  assert.ok(await has('[aria-label="Dilshod Karimov: tarix"]'));
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Oyni yopish'))`), false);
  await click('[role="tab"]', 'Oylik shartlari');
  await wait(`document.querySelectorAll('[data-testid="payroll-person"]').length > 0`);
  assert.equal(await has('[aria-label="Dilshod Karimov: oylik sharti"]'), false);
  assert.match(await text('[data-testid="payroll-terms"]'), /Shartni faqat do‘kon egasi yoki o‘rinbosar o‘zgartiradi/);
  assert.equal((await browser.evaluate(`payrollQA.requests.filter(row => row.method !== 'GET').length`)), 0);
  console.log('PASS an accountant sees the pay without any money buttons');

  // A cashier given only «Xodimlarga ish haqi berish»: reads the sheet and gives pay, nothing else.
  await open('payer', '/payroll', sheetReady('Dekabr 2026'));
  assert.ok(await has('a[href="/payroll"]'), 'The pay right opens «Xodimlar oyligi»');
  assert.ok(await has('[aria-label="Dilshod Karimov: pul berish"]'));
  for (const label of ['Dilshod Karimov: bonus yoki jarima', 'Dilshod Karimov: ishlagan kunlar', 'Dilshod Karimov: tuzatish']) {
    assert.equal(await has(`[aria-label="${label}"]`), false, label);
  }
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].some(node => node.textContent.includes('Oyni yopish'))`), false);
  await press('Madina Yusupova: pul berish');
  await wait(`Boolean(document.querySelector('dialog[open] [data-testid="payroll-pay-form"]'))`);
  assert.equal(await browser.evaluate(`document.querySelector('dialog[open] [aria-label="To‘lov usuli"]').value`), 'cash');
  await type('dialog[open] [aria-label="Summa"]', '300000');
  await click('dialog[open] button[type="submit"]', 'Yozish');
  await wait(`!document.querySelector('dialog[open]') && payrollQA.requests.some(row => row.method === 'POST' && row.path.endsWith('/employees/52/payments/'))`);
  const [given] = await requests('POST', '/employees/52/payments/$');
  assert.deepEqual([given.kind, given.amount, given.method], ['advance', '300000', 'cash']);
  console.log('PASS a cashier with the pay right gives pay from the till and nothing else');

  // A seller: no shop pay, only their own.
  await open('seller', '/my-pay', `Boolean(document.querySelector('[data-testid="my-pay-line"]'))`);
  assert.ok(await has('a[href="/my-pay"]'), 'The menu has «Mening oyligim»');
  assert.equal(await has('a[href="/payroll"]'), false, 'A seller has no «Xodimlar oyligi»');
  const mine = await text('[data-testid="my-pay"]');
  assert.match(mine, /Dilshod Karimov/);
  assert.match(mine, /Belgilangan qism: 3 000 000 UZS \(31\/31 kun\)/);
  assert.match(mine, /Foiz qismi: 476 000 UZS \(23 800 000 UZS dan\)/);
  assert.match(mine, /01\.10\.2026 dan · oyiga 3 000 000, 2% savdodan UZS/);
  assert.doesNotMatch(mine, /Madina|Sardor/);
  await screenshot('06-mening-oyligim.png');
  await browser.call('Page.navigate', { url: `${base}/payroll` });
  await wait(`document.body.textContent.includes('Xodimlar oyligini ko‘rish uchun ruxsat kerak')`);
  console.log('PASS a seller sees only their own pay');

  assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
  console.log('payroll: sheet, advance, fine, worked days, terms, month close, journal and role limits work in a browser');
} finally {
  await browser?.close();
  await server?.close();
}
