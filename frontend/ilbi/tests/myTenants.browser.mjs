import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const shots = process.env.ILBI_MY_TENANTS_QA_DIR || join(tmpdir(), 'ilbi-my-tenants-qa');
let server, browser;
try {
  await mkdir(shots, { recursive: true });
  server = await createServer({ root:fileURLToPath(new URL('..',import.meta.url)),cacheDir:'node_modules/.vite-my-tenants-qa',optimizeDeps:{include:['react','react-dom/client','react-router-dom','lucide-react','qrcode']},logLevel:'error',server:{host:'127.0.0.1',port:0} });
  await server.listen();
  browser = await launchBrowser({ width:1440,height:1100 });
  await browser.call('Page.navigate',{url:`http://127.0.0.1:${server.httpServer.address().port}/tests/browser/myTenants.html`});
  const wait = async expression => {
    for(let i=0;i<200;i++){if(await browser.evaluate(expression))return;await delay(40);}
    throw Error(`Timeout: ${expression}\n${browser.errors.join('\n')}`);
  };
  const screenshot = async name => {const{data}=await browser.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(shots,name),Buffer.from(data,'base64'));};
  const row = id => `document.querySelector('[data-paused-tenant="${id}"]')`;
  const resumeCalls = () => browser.evaluate(`tenantsQA.requests.filter(item=>item.path.endsWith('/activate/')).map(item=>item.method+' '+item.path+' '+item.tenant)`);
  const clickResume = id => browser.evaluate(`${row(id)}.querySelector('button').click()`);
  const answer = text => browser.evaluate(`(()=>{const button=[...document.querySelectorAll('dialog[open] button')].find(node=>node.textContent.trim()===${JSON.stringify(text)});if(!button)throw Error('Missing dialog button');button.click();})()`);

  // An owner whose only shops are switched off sees them, and which ones they may reopen.
  await wait(`Boolean(${row(8)}) && Boolean(${row(9)})`);
  assert.match(await browser.evaluate('document.body.innerText'), /Hozir ishlayotgan do‘kon yo‘q/);
  assert.equal(await browser.evaluate('document.querySelector("#paused-tenants-title").innerText.replace(/\\s+/g," ")'), 'To‘xtatilgan do‘konlar 2 ta');
  assert.equal(await browser.evaluate(`${row(8)}.querySelector('button').innerText.trim()`), 'Qayta yoqish');
  assert.match(await browser.evaluate(`${row(8)}.innerText`), /Siz to‘xtatgansiz/);
  assert.match(await browser.evaluate(`${row(8)}.innerText`), /To‘xtatilgan vaqt/);
  assert.equal(await browser.evaluate(`${row(9)}.querySelector('button')`), null, 'A platform hold offers no reopen button');
  assert.match(await browser.evaluate(`${row(9)}.innerText`), /Platforma tomonidan to‘xtatilgan/);
  await screenshot('paused-light.png');

  // Nothing is sent until the owner confirms.
  await clickResume(8);
  await wait('Boolean(document.querySelector("dialog[open]"))');
  assert.match(await browser.evaluate('document.querySelector("dialog[open]").innerText'), /Yunusobod do‘koni/);
  await answer('Bekor qilish');
  await wait('!document.querySelector("dialog[open]")');
  assert.deepEqual(await resumeCalls(), []);

  // A failed request says so and leaves the shop in the list.
  await browser.evaluate('tenantsQA.failResume=true');
  await clickResume(8);
  await wait('Boolean(document.querySelector("dialog[open]"))');
  await answer('Qayta yoqish');
  await wait('document.body.innerText.includes("Sinov: hozir yoqib bo‘lmadi")');
  await wait(`Boolean(${row(8)}) && !${row(8)}.querySelector('button').disabled`);
  assert.equal((await resumeCalls()).length, 1);
  assert.equal(await browser.evaluate('tenantsQA.profileRefreshes'), 0);

  // Confirmed: one request, the shop moves to the working list and becomes the working shop.
  await browser.evaluate('tenantsQA.failResume=false');
  await clickResume(8);
  await wait('Boolean(document.querySelector("dialog[open]"))');
  await answer('Qayta yoqish');
  await wait(`!${row(8)} && document.body.innerText.includes('Faol do‘kon')`);
  assert.deepEqual((await resumeCalls()).slice(1), ['POST /api/v1/tenants/8/activate/ null']);
  assert.equal(await browser.evaluate('tenantsQA.profileRefreshes'), 1);
  assert.equal(await browser.evaluate('document.body.innerText.includes("Hozir ishlayotgan do‘kon yo‘q")'), false);
  assert.equal(await browser.evaluate('document.querySelector("#paused-tenants-title").innerText.replace(/\\s+/g," ")'), 'To‘xtatilgan do‘konlar 1 ta');
  assert.equal(await browser.evaluate(`Boolean(${row(9)})`), true);
  assert.equal(await browser.evaluate('localStorage.getItem("ilbi_active_tenant:51")'), '8');
  assert.match(await browser.evaluate('document.body.innerText'), /do‘koni qayta yoqildi/);

  await browser.evaluate('document.documentElement.setAttribute("data-theme","dark")');
  await delay(150);
  await screenshot('paused-dark.png');
  await browser.resize(390,900);
  await delay(200);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth'), true, 'Paused shops must fit a phone screen');
  await screenshot('paused-mobile.png');
  assert.deepEqual(browser.errors, []);
  console.log('PASS paused shops: list, platform hold without a button, cancel, failure, reopen, working shop selected, dark and phone layouts.');
} finally {
  if(browser)await browser.close();
  if(server)await server.close();
}
