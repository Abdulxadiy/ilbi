// The administrator's "Platforma xabarlari" settings in a real browser against a synthetic API:
// before anything is saved every kind is on and goes to the private chat; switching kinds off,
// choosing the admin group and the summary time saves exactly those values; a group without a
// negative chat ID is refused with the server's words; the test message is sent only for saved
// settings; the nightly backup state is shown with its warnings, a failure's reason and the
// GitHub log link; the page also works on a 390 px phone screen. Set PLATFORM_ALERTS_SHOTS to a
// folder to save screenshots.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';
import { installPlatformAlertsFixture } from './browser/platformAlertsFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.PLATFORM_ALERTS_SHOTS;
let server, browser;
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1440, height: 1000, reducedMotion: true });
  await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify({ role: 'platform_admin' })})` });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPlatformAlertsFixture.toString()})()` });

  const js = value => JSON.stringify(value);
  const section = '[data-testid="platform-alerts"]';
  const wait = async (expression, tries = 200) => {
    for (let i = 0; i < tries; i++) { if (await browser.evaluate(expression).catch(() => false)) return; await delay(40); }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n') + '\n' + JSON.stringify(await browser.evaluate('window.platformAlertsQA?.requests').catch(() => null)));
  };
  const text = () => browser.evaluate(`(document.querySelector(${js(section)})?.textContent || '').replace(/[\\u00a0\\u202f]/g, ' ')`);
  const click = (selector, label) => browser.evaluate(`(() => {
    const node = [...document.querySelectorAll(${js(selector)})].filter(node => node.textContent.trim().includes(${js(label)})).at(-1);
    if (!node) throw Error('Missing: ' + ${js(label)});
    node.click();
  })()`);
  const toggle = key => browser.evaluate(`document.querySelector(${js(`${section} input[data-api-field="${key}"]`)}).click()`);
  const type = (field, value) => browser.evaluate(`(() => {
    const input = document.querySelector(${js(`${section} input[data-api-field="${field}"]`)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const button = label => `[...document.querySelectorAll(${js(`${section} button`)})].find(node => node.textContent.includes(${js(label)}))`;
  const screenshot = async (name, selector = section) => {
    if (!shots) return;
    await browser.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style id="qa-shot">.toast-container{display:none!important}</style>')`);
    await browser.evaluate(`document.querySelector(${js(selector)})?.scrollIntoView({ block: 'start' })`);
    await delay(200);
    const result = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(shots, name), Buffer.from(result.data, 'base64'));
    await browser.evaluate(`document.getElementById('qa-shot')?.remove()`);
  };

  // 1. Before anything is saved: every kind on, the private chat, the note that says so.
  await browser.call('Page.navigate', { url: `${base}/services` });
  await wait(`Boolean(document.querySelector(${js(`${section} form`)}))`);
  let shown = await text();
  for (const label of ['Platforma xabarlari', 'Server xatoliklari', 'Platforma holati', 'Zaxira nusxalar', 'Yangi versiya', 'Xavfsizlik', 'Sotuvchi profillari', 'Kunlik platforma hisoboti', '7 / 7 yoqilgan', 'Hali saqlanmagan', 'Do‘kon hisobotlari bu yerga kelmaydi']) {
    assert.ok(shown.includes(label), `Missing on the page: ${label}`);
  }
  assert.equal(await browser.evaluate(`document.querySelectorAll(${js(`${section} input[type=checkbox]:checked`)}).length`), 7);
  assert.equal(await browser.evaluate(`${button('Sozlamalarni saqlash')}.disabled`), true, 'Nothing to save yet');
  assert.equal(await browser.evaluate(`document.querySelector(${js(`${section} input[data-api-field="daily_summary_time"]`)}).value`), '09:00');
  await screenshot('01-platforma-xabarlari-boshlangich.png');
  console.log('PASS before saving, every kind is on and goes to the private chat');

  // 2. A group target needs a negative chat ID: the server's words are shown, nothing is kept.
  await toggle('reviews');
  await click(`${section} [role="button"][aria-haspopup="listbox"]`, 'Mening shaxsiy Telegramimga');
  await wait(`[...document.querySelectorAll('[role="option"]')].some(node => node.textContent.includes('Shaxsiy chat va admin guruhiga'))`);
  await click('[role="option"]', 'Shaxsiy chat va admin guruhiga');
  await wait(`Boolean(document.querySelector(${js(`${section} input[data-api-field="group_chat_id"]`)}))`);
  await type('group_chat_id', '12345');
  await browser.evaluate(`document.querySelector(${js(`${section} input[data-api-field="group_chat_id"]`)}).removeAttribute('pattern')`);
  await browser.evaluate(`${button('Sozlamalarni saqlash')}.click()`);
  await wait(`(document.querySelector(${js(`${section} [role="alert"]`)})?.textContent || '').includes('manfiy raqamli chat ID')`);
  assert.equal((await browser.evaluate('platformAlertsQA.settings')).saved, false);
  console.log('PASS a group without a negative chat ID is refused with the server message');

  // 3. Kinds off, the admin group and the time are saved exactly; the test waits for a save.
  await type('group_chat_id', '-1009990002');
  await toggle('errors');
  await type('daily_summary_time', '08:30');
  assert.equal(await browser.evaluate(`${button('Sinov xabari')}.disabled`), true, 'No test of unsaved settings');
  await screenshot('02-platforma-xabarlari-tahrir.png');
  await browser.evaluate(`${button('Sozlamalarni saqlash')}.click()`);
  await wait(`platformAlertsQA.settings.saved === true`);
  const saved = (await browser.evaluate('platformAlertsQA.saves')).at(-1);
  assert.deepEqual(saved, {
    target: 'both', group_chat_id: '-1009990002', errors: false, health: true, backups: true, releases: true,
    security: true, reviews: false, daily_summary: true, daily_summary_time: '08:30',
  });
  await wait(`!(document.querySelector(${js(section)})?.textContent || '').includes('Hali saqlanmagan')`);
  shown = await text();
  assert.ok(shown.includes('5 / 7 yoqilgan'));
  assert.equal(await browser.evaluate(`${button('Sozlamalarni saqlash')}.disabled`), true);
  await browser.evaluate(`${button('Sinov xabari')}.click()`);
  await wait(`platformAlertsQA.tests === 1`);
  await screenshot('03-platforma-xabarlari-saqlandi.png');
  console.log('PASS chosen kinds, the admin group and the time are saved; the test message follows');

  // 4. With the daily summary off its time cannot be edited.
  await toggle('daily_summary');
  assert.equal(await browser.evaluate(`document.querySelector(${js(`${section} input[data-api-field="daily_summary_time"]`)}).disabled`), true);
  await toggle('daily_summary');
  console.log('PASS the summary time follows its switch');

  // 5. The nightly backup state: a good backup without an off-server copy is a warning that says
  // where to set it up; a failed attempt shows its reason, the last good backup and the log link.
  const backupBox = '[data-testid="platform-backup-status"]';
  const backupText = () => browser.evaluate(`(document.querySelector(${js(backupBox)})?.textContent || '').replace(/[\\u00a0\\u202f]/g, ' ')`);
  assert.equal(await browser.evaluate(`document.querySelector(${js(backupBox)}).dataset.tone`), 'warning');
  let backupShown = await backupText();
  for (const label of ['Zaxira nusxa holati', 'Oxirgi zaxira: ', '52,0 MB', 'Serverdan tashqari nusxa sozlanmagan', 'ops/README.md', 'Serverda 9 ta nusxa saqlanmoqda', 'Tiklash sinovi hali o‘tkazilmagan']) {
    assert.ok(backupShown.includes(label), `Missing in the backup state: ${label}`);
  }
  await screenshot('05-zaxira-holati-ogohlantirish.png', backupBox);
  await browser.evaluate(`sessionStorage.setItem('platformAlertsQA.backup', JSON.stringify({
    last: { status: 'failed', at: new Date().toISOString(), detail: 'pg_dump: connection refused', run_url: 'https://github.com/example/ilbi/actions/runs/123457' },
    last_ok: { at: new Date(Date.now() - 26 * 3600 * 1000).toISOString(), bytes: 50 * 1024 ** 2, offsite: 'ok' },
    drill: { status: 'ok', at: new Date(Date.now() - 6 * 86400 * 1000).toISOString(), tables: 120, seconds: 41 }, stale_hours: 26,
  }))`);
  await browser.call('Page.reload', {});
  await wait(`document.querySelector(${js(backupBox)})?.dataset.tone === 'error'`);
  backupShown = await backupText();
  for (const label of ['Oxirgi urinish xato', 'Sabab: pg_dump: connection refused', 'Oxirgi muvaffaqiyatli zaxira:', '50,0 MB', 'o‘tdi (120 ta jadval, 41 soniya)', 'GitHub’dagi jurnal']) {
    assert.ok(backupShown.includes(label), `Missing in the failed backup state: ${label}`);
  }
  const link = await browser.evaluate(`(() => { const a = document.querySelector(${js(`${backupBox} a`)}); return { href: a.href, target: a.target, rel: a.rel }; })()`);
  assert.deepEqual(link, { href: 'https://github.com/example/ilbi/actions/runs/123457', target: '_blank', rel: 'noreferrer' });
  await screenshot('06-zaxira-holati-xato.png', backupBox);
  console.log('PASS the backup state shows its warning, a failure reason and the GitHub log link');

  // 6. A 390 px phone screen: nothing wider than the screen, every switch reachable.
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await browser.call('Page.navigate', { url: `${base}/services` });
  await wait(`Boolean(document.querySelector(${js(`${section} form`)}))`);
  const overflow = await browser.evaluate(`[...document.querySelectorAll(${js(`${section} *`)})].filter(node => node.getBoundingClientRect().right > window.innerWidth + 1).map(node => node.tagName + '.' + node.className).slice(0, 5)`);
  assert.deepEqual(overflow, [], 'Nothing sticks out on a phone');
  await screenshot('04-platforma-xabarlari-telefon.png');
  await screenshot('07-zaxira-holati-telefon.png', backupBox);
  console.log('PASS the settings fit a 390 px phone screen');

  assert.deepEqual(browser.errors, [], 'No browser errors');
} finally {
  await browser?.close();
  await server?.close();
}
