// The platform administrator's side of the real app: what a shop account uses and the
// administrator does not is absent, and the addresses of shop sections lead back home.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server;
const browsers = [];
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  async function wait(browser, expression) {
    for (let i = 0; i < 200; i++) {
      try { if (await browser.evaluate(expression)) return; }
      catch (error) {
        if (!/Inspected target navigated or closed|Execution context was destroyed|Cannot find (?:default execution context|context with specified id)/.test(error.message)) throw error;
      }
      await delay(40);
    }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  }
  async function open(path, options = {}) {
    const browser = await launchBrowser({ width: 1280, height: 900, reducedMotion: true });
    browsers.push(browser);
    await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
    await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify(options)})` });
    await browser.call('Page.navigate', { url: base + path });
    await wait(browser, 'Boolean(document.querySelector(".sidebar"))');
    return browser;
  }
  async function release(browser) {
    assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
    await browser.close(); browsers.splice(browsers.indexOf(browser), 1);
  }
  const visited = (browser, part, method) => browser.evaluate(`authQA.requests.some(item => item.path.includes(${JSON.stringify(part)})${method ? ` && item.method === ${JSON.stringify(method)}` : ''})`);
  const has = (browser, selector) => browser.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  const says = (browser, text) => browser.evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`);

  // 1. The frame around every page.
  const home = await open('/dashboard');
  await wait(home, 'document.body.innerText.includes("Platforma")');
  await delay(600);
  assert.equal(await has(home, '.support-launcher'), false, 'The help button is for people who ask; the administrator answers');
  assert.equal(await has(home, '.workspace-switch'), false, 'The quick till layout is not offered to the administrator');
  assert.equal(await has(home, '.sidebar a[href="/download"]'), false, 'The desktop till is not the administrator’s tool');
  assert.equal(await has(home, '.sidebar button[aria-label="Murojaatlar"]'), true, 'The bell is the support queue');
  for (const shopOnly of ['/pos', '/catalog', '/inventory', '/sales', '/debts', '/b2b', '/shifts', '/reports', '/my-tenants']) {
    assert.equal(await has(home, `.sidebar a[href="${shopOnly}"]`), false, `${shopOnly} is a shop section`);
  }
  for (const own of ['/dashboard', '/accounts', '/tenants', '/seller-profiles/review', '/history', '/employees', '/audit', '/services', '/support', '/docs', '/profile']) {
    assert.equal(await has(home, `.sidebar a[href="${own}"]`), true, `${own} belongs to the administrator`);
  }
  console.log('PASS the administrator’s frame: no help button, no till layout switch, no desktop download, no shop section');
  await release(home);

  // 2. A shop section typed into the address bar leads back to the control centre.
  for (const address of ['/pos', '/catalog', '/inventory/documents', '/inventory/stocktakes/new', '/inventory/analysis', '/suppliers', '/sales', '/debts', '/b2b', '/shifts', '/reports']) {
    const page = await open(address);
    await wait(page, 'location.pathname === "/dashboard"');
    assert.equal(await page.evaluate('authQA.requests.some(item => /\\/(catalog|inventory|sales|cashbox|analytics)\\//.test(item.path))'), false, `${address} must not ask a shop API for the administrator`);
    await release(page);
  }
  console.log('PASS eleven shop addresses open the control centre and ask no shop API');

  // 3. The help centre is a queue to answer from, with nothing of the asking side.
  const desk = await open('/support');
  await wait(desk, 'Boolean(document.querySelector("[data-support-operator]"))');
  await wait(desk, 'authQA.requests.some(item => item.path === "/api/v1/support/inbox/")');
  await delay(500);
  assert.equal(await has(desk, '.support-contact-chips'), false, 'No "call us / write to us" for the one who answers');
  assert.equal(await says(desk, 'Yangi murojaat'), false, 'The administrator files no request');
  assert.equal(await says(desk, 'Qo‘llanmalar'), false, 'The customer guides tab is not part of the queue');
  assert.equal(await says(desk, 'Operator javob berguncha xabaringiz saqlanadi'), false);
  assert.equal(await says(desk, 'Menga biriktirilgan'), true, 'The queue filters stay');
  assert.equal(await visited(desk, '/support/conversations/'), false, 'Never the customer endpoint');
  assert.equal(await visited(desk, '/support/metadata/'), false, 'The contact details are not even requested');
  assert.equal(await visited(desk, '/api/v1/docs/'), false);
  console.log('PASS the help centre is the queue alone: no contacts, no new request, no customer guides');
  await release(desk);

  // 4. An address with ?doc= (a link meant for customers) still opens the queue.
  const linked = await open('/support?doc=maxfiylik_siyosati');
  await wait(linked, 'Boolean(document.querySelector("[data-support-operator]"))');
  assert.equal(await has(linked, '.support-docs-workspace'), false);
  console.log('PASS a customer guide link does not strand the administrator outside the queue');
  await release(linked);

  // 5. The profile names the administrator's scope instead of an empty list of shops.
  const profile = await open('/profile');
  await wait(profile, 'Boolean(document.querySelector("[data-profile-scope]"))');
  assert.equal(await says(profile, 'Do‘konlaringiz'), false);
  assert.equal(await says(profile, 'Hech qaysi do‘konga biriktirilmagan'), false);
  assert.equal(await says(profile, 'Butun platforma'), true);
  console.log('PASS the profile shows the administrator’s scope, not "attached to no shop"');
  await release(profile);

  // 6. The control centre: what waits comes first, then the server, the backup, the sign-ins and every area.
  const centre = await open('/dashboard');
  await wait(centre, 'Boolean(document.querySelector("[data-attention-item]"))');
  assert.deepEqual(await centre.evaluate('[...document.querySelectorAll("[data-attention-item]")].map(node => node.dataset.attentionItem)'), ['health:disk', 'support']);
  assert.equal(await centre.evaluate('document.querySelector("[data-attention-item=support]").getAttribute("href")'), '/support');
  assert.equal(await centre.evaluate('document.querySelector("[data-attention-item=\\"health:disk\\"]").tagName'), 'DIV', 'A problem with no page of its own is not a link');
  assert.equal(await centre.evaluate('document.querySelector("[data-check=disk]").classList.contains("centre-bad")'), true);
  assert.equal(await centre.evaluate('document.querySelector("[data-check=site]").innerText.includes("bu serverda tekshirilmaydi")'), true);
  assert.equal(await centre.evaluate('document.querySelector("[data-centre-backup]").innerText.includes("Hali zaxira natijasi kelmagan")'), true);
  const security = await centre.evaluate('document.querySelector("[data-centre-security]").innerText');
  for (const part of ['7 brauzer', '5 mobil ilova', '3 kompyuter ilovasi', '120 daqiqa', '30 daqiqa']) assert.ok(security.replace(/\s+/g, ' ').includes(part), part);
  assert.equal(await centre.evaluate('document.querySelector("[data-centre-health]").innerText.replace(/\\s+/g, " ").includes("— yetkazilmagan Telegram xabari")'), true, 'An unknown counter is a dash, not a zero');
  assert.deepEqual(await centre.evaluate('[...document.querySelectorAll("[data-centre-areas] a")].map(node => node.getAttribute("href"))'),
    ['/accounts', '/tenants', '/seller-profiles/review', '/employees', '/support', '/services', '/history', '/audit', '/docs']);
  assert.equal(await says(centre, 'v1.17.1'), true);
  assert.equal(await visited(centre, '/platform/overview/'), false);
  if (process.env.ADMIN_SHOTS) {
    const { writeFile } = await import('node:fs/promises');
    await delay(400);
    const shot = await centre.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(`${process.env.ADMIN_SHOTS}/boshqaruv-markazi.png`, Buffer.from(shot.data, 'base64'));
  }
  await centre.resize(390, 850);
  await delay(250);
  assert.equal(await centre.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'The control centre fits a phone');
  console.log('PASS the control centre lists what waits first, then server checks, backup, sign-ins by app and every management area; it fits a phone');
  await release(centre);

  // 7. A shop owner keeps every one of these.
  const owner = await open('/profile', { role: 'owner' });
  await wait(owner, 'Boolean(document.querySelector(".support-launcher"))');
  assert.equal(await has(owner, '.sidebar a[href="/download"]'), true);
  assert.equal(await has(owner, '.workspace-switch'), true);
  assert.equal(await has(owner, '[data-profile-scope]'), false);
  assert.equal(await says(owner, 'Do‘konlaringiz'), true);
  console.log('PASS a shop owner still has the help button, the layout switch, the download link and the shop list');
  await release(owner);
} finally {
  await Promise.all(browsers.map(browser => browser.close().catch(() => {})));
  if (server) await server.close();
}
