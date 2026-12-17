// The debts page's payments journal (Mijoz nasiyalari → Qarz to‘lovlari jurnali) in a real browser
// against a synthetic API: it opens on this month; "Barcha vaqt" shows every payment with the totals
// of the whole filter; calendar days, the entry kind and the search are asked as chosen, remembered
// per shop, and sent unchanged to the Excel file, which is named after the days; a customer's name
// opens their own payment history. Set DEBT_JOURNAL_SHOTS to a folder for screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installDebtJournalFixture } from './browser/debtJournalFixture.js';
import { pickDay, rangeEnd } from './browser/datePick.js';
import { presetRange, shiftDayKey } from '../src/utils/dateRange.js';
import { shopDayKey } from '../src/utils/displayFormat.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.DEBT_JOURNAL_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 1000, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'owner' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installDebtJournalFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const wait = async (expression, tries = 250) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.journalQA?.requests').catch(() => null)));
  };
  const filter = '[data-testid="date-range-filter"]';
  const pressed = () => browser.evaluate(`[...document.querySelectorAll(${js(filter + ' .date-range-pill[aria-pressed="true"]')})].map(node => node.textContent.trim())`);
  const clickButton = label => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${js(label)});
    if (!node) throw Error('Missing button: ' + ${js(label)});
    node.click();
  })()`);
  const journal = '/api/v1/sales/debt-payments/';
  const waitJournal = async expected => {
    await wait(`(() => { const params = journalQA.requests.filter(row => row.path === ${js(journal)}).at(-1)?.params || {};
      return ${js(Object.entries(expected))}.every(([key, value]) => params[key] === (value ?? undefined))
        && Object.keys(params).every(key => key === 'page' || key === 'page_size' || ${js(Object.keys(expected))}.includes(key)); })()`);
    await delay(250);
  };
  const names = () => browser.evaluate(`[...document.querySelectorAll('[data-testid="journal-row"]')].map(row => (row.querySelector('td:nth-child(2) button').textContent + ' ' + row.querySelector('td:nth-child(5) div').textContent).replace(/\\s+/g, ' ').trim())`);
  const card = id => browser.evaluate(`document.querySelector('[data-testid=${js(id)}]').innerText.replace(/\\s+/g, ' ')`);
  const today = shopDayKey();
  const month = presetRange('month', today);
  const ages = { 901: 0, 902: 2, 903: 5, 904: 12, 905: 45 };
  const dayOf = id => shopDayKey(Date.now() - ages[id] * 86400000);

  // 1. The journal opens on this month and lists only this month's payments.
  await browser.call('Page.navigate', { url: `${base}/debts?bolim=tolovlar` });
  await wait(`Boolean(document.querySelector('[data-testid="debt-journal"] ${filter}'))`);
  await waitJournal({ date_from: month.dateFrom, date_to: month.dateTo });
  assert.deepEqual(await pressed(), ['Shu oy']);
  const thisMonth = Object.keys(ages).filter(id => dayOf(id) >= month.dateFrom && dayOf(id) <= month.dateTo);
  await wait(`document.querySelectorAll('[data-testid="journal-row"]').length === ${thisMonth.length}`);
  console.log('PASS the payments journal opens on this month');

  // 2. All time: every payment, newest first, with the totals of the whole filter.
  await clickButton('Barcha vaqt');
  await waitJournal({});
  assert.deepEqual(await names(), [
    'Dilnoza Karimova +150 000 UZS', 'Bekzod Aliyev +80 000 UZS', 'Dilnoza Karimova +$20.00',
    'Bekzod Aliyev -5 000 UZS', 'Dilnoza Karimova +30 000 UZS',
  ]);
  assert.match(await card('journal-paid-UZS'), /260 000 UZS Naqd 180 000 UZS · Karta 80 000 UZS/);
  assert.match(await card('journal-paid-USD'), /\$20\.00 Naqd \$20\.00 · Karta \$0\.00/);
  assert.match(await card('journal-corrections'), /-5 000 UZS 1 ta tuzatish/);
  assert.match(await card('journal-count'), /5 ta/);
  assert.ok((await browser.evaluate('document.body.innerText')).replace(/\s+/g, ' ').includes('63 250 UZS so‘m qarziga (kurs 12 650)'));
  if (shots) {
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container,.help-launcher{display:none!important}</style>')`);
    await browser.evaluate(`document.querySelector('[data-testid="debt-journal"]').scrollIntoView({ block: 'start' })`);
    await delay(250);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, '19-qarz-tolovlari-jurnali.png'), Buffer.from(result.data, 'base64'));
  }
  console.log('PASS all time lists every payment with totals per currency, kind and corrections');

  // 3. Calendar days, the entry kind and a search are asked as chosen and sent to the Excel file.
  const from = shiftDayKey(today, -13), to = shiftDayKey(today, -1);
  await clickButton('Sana tanlash');
  await wait(`Boolean(document.querySelector('.date-range-custom'))`);
  await pickDay(browser, rangeEnd('from'), from);
  await pickDay(browser, rangeEnd('to'), to);
  await waitJournal({ date_from: from, date_to: to });
  assert.deepEqual(await names(), ['Bekzod Aliyev +80 000 UZS', 'Dilnoza Karimova +$20.00', 'Bekzod Aliyev -5 000 UZS']);
  await browser.evaluate(`document.querySelector('[aria-haspopup="listbox"][aria-label="Yozuv turi"]').click()`);
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.trim() === 'Faqat to‘lovlar')`);
  await browser.evaluate(`[...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === 'Faqat to‘lovlar').click()`);
  await waitJournal({ date_from: from, date_to: to, kind: 'payments' });
  assert.deepEqual(await names(), ['Bekzod Aliyev +80 000 UZS', 'Dilnoza Karimova +$20.00']);
  await browser.evaluate(`(() => {
    const input = document.querySelector('input[aria-label="To‘lovlardan qidirish"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Bekzod');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitJournal({ date_from: from, date_to: to, kind: 'payments', search: 'Bekzod' });
  assert.deepEqual(await names(), ['Bekzod Aliyev +80 000 UZS']);
  await wait(`document.body.innerText.includes('Topildi: 1 ta')`);
  await clickButton('Excel: qarz to‘lovlari');
  await wait('journalQA.downloads.length === 1');
  assert.deepEqual(await browser.evaluate('journalQA.downloads'), [`ilbi-qarz-tolovlari-${from}-${to}.xlsx`]);
  const exports = await browser.evaluate(`journalQA.requests.filter(row => row.path.endsWith('/export/')).map(row => [row.path, row.params])`);
  assert.deepEqual(exports, [
    ['/api/v1/sales/debt-payments/export/', { search: 'Bekzod', kind: 'payments', date_from: from, date_to: to }],
  ]);
  console.log('PASS calendar days, entry kind and search are asked as chosen and the Excel file follows them');

  // 4. The days and the kind are remembered for this shop after a reload.
  // Page.reload returns before the old page is gone: wait for the new one, so nothing below
  // is read from (or clicked on) the page that is being replaced.
  await browser.evaluate('window.qaBeforeReload = true');
  await browser.call('Page.reload', {});
  await wait(`!window.qaBeforeReload && document.readyState === 'complete'`);
  await wait(`Boolean(document.querySelector('[data-testid="debt-journal"] ${filter}'))`);
  await waitJournal({ date_from: from, date_to: to, kind: 'payments' });
  assert.deepEqual(await pressed(), ['Sana tanlash']);
  const remembered = await browser.evaluate(`JSON.parse(localStorage.getItem('ilbi_debt_journal_v1:7'))`);
  assert.deepEqual([remembered.datePreset, remembered.kind], ['custom', 'payments']);
  console.log('PASS the days and the kind are remembered for the shop');

  // 5. A customer's name opens their own history on its payments tab; the other tab is the customers list.
  await wait(`document.querySelectorAll('[data-testid="journal-row"]').length === 2`);
  await browser.evaluate(`[...document.querySelectorAll('[data-testid="journal-row"] td:nth-child(2) button')].find(node => node.textContent.trim() === 'Dilnoza Karimova').click()`);
  await wait(`journalQA.requests.some(row => row.path === '/api/v1/sales/counterparties/811/payments/')`);
  await wait(`(document.querySelector('dialog[open]')?.innerText || '').includes('Dilnoza Karimova') && (document.querySelector('dialog[open]')?.innerText || '').includes('Oy boshidagi qarz')`);
  await browser.evaluate(`[...document.querySelectorAll('dialog[open] button')].find(node => node.textContent.trim() === 'Yopish').click()`);
  await wait(`!document.querySelector('dialog[open]')`);
  await clickButton('Mijozlar va qarzlar');
  await wait(`!document.querySelector('[data-testid="debt-journal"]') && document.body.innerText.includes('Hali mijoz qo‘shilmagan')`);
  assert.equal(await browser.evaluate('location.search'), '');
  console.log('PASS a customer opens their own payments, and the customers tab comes back');

  assert.deepEqual(browser.errors, []);
} finally {
  await browser?.close();
  await server?.close();
}
