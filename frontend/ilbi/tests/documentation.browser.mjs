import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';

// A platform administrator edits the guides. A slow answer for a tab they already
// left must not land in the editor of the tab they are on, or saving would write
// one document's text over another's.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser;
try {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: 'node_modules/.vite-documentation-qa',
    optimizeDeps: { include: ['react', 'react-dom/client', 'lucide-react'] }, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  browser = await launchBrowser({ width: 1280, height: 900 });
  await browser.call('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/tests/browser/documentation.html` });
  const wait = async expression => {
    for (let i = 0; i < 200; i++) { if (await browser.evaluate(expression)) return; await delay(40); }
    throw Error(`Timeout: ${expression}\n${browser.errors.join('\n')}`);
  };
  const button = text => `[...document.querySelectorAll('button')].find(node => node.textContent.trim() === ${JSON.stringify(text)})`;
  const click = text => browser.evaluate(`(() => { const node = ${button(text)}; if (!node) throw Error('Missing button: ' + ${JSON.stringify(text)}); node.click(); })()`);
  const answer = (key, body, status = 200) => browser.evaluate(`docsQA.answer(${JSON.stringify(key)}, ${JSON.stringify(body)}, ${status})`);
  const waiting = key => `(docsQA.waiting[${JSON.stringify(key)}] || []).length > 0`;
  const page = () => browser.evaluate('document.body.innerText');
  const doc = (title, content) => ({ title, content, can_edit: true });

  // The default guide opens.
  await wait(waiting('platform_admin_amaliy_qollanma'));
  await answer('platform_admin_amaliy_qollanma', doc('Administrator yo‘riqnomasi', 'ADMIN YORIQNOMA MATNI'));
  await wait('document.body.innerText.includes("ADMIN YORIQNOMA MATNI")');
  await wait(`Boolean(${button('Qo‘llanmani Tahrirlash')}) && !${button('Qo‘llanmani Tahrirlash')}.disabled`);

  // Two tabs opened quickly; the first answer arrives last.
  await wait(`Boolean(${button('Ommaviy oferta')})`);
  await click('Ommaviy oferta');
  await wait(waiting('ommaviy_oferta'));
  assert.equal(await browser.evaluate(`${button('Qo‘llanmani Tahrirlash')}.disabled`), true, 'No editing while the document is loading');
  await click('Maxfiylik siyosati');
  await wait(waiting('maxfiylik_siyosati'));
  await answer('maxfiylik_siyosati', doc('Maxfiylik siyosati', 'MAXFIYLIK SIYOSATI MATNI'));
  await wait('document.body.innerText.includes("MAXFIYLIK SIYOSATI MATNI")');
  await answer('ommaviy_oferta', doc('Ommaviy oferta', 'OMMAVIY OFERTA MATNI'));
  await delay(300);
  const shown = await page();
  assert.ok(shown.includes('MAXFIYLIK SIYOSATI MATNI'), 'The open tab keeps its own text');
  assert.ok(!shown.includes('OMMAVIY OFERTA MATNI'), 'The late answer for the tab left behind is dropped');

  // Editing and saving that tab sends its own text under its own name.
  await click('Qo‘llanmani Tahrirlash');
  await wait('Boolean(document.querySelector("textarea"))');
  assert.equal(await browser.evaluate('document.querySelector("textarea").value'), 'MAXFIYLIK SIYOSATI MATNI');
  await click('Saqlash');
  await wait('docsQA.saves.length === 1');
  assert.deepEqual(await browser.evaluate('docsQA.saves[0]'), { doc: 'maxfiylik_siyosati', content: 'MAXFIYLIK SIYOSATI MATNI' });

  // A document that cannot be read cannot be edited, so nothing is saved over it.
  await click('Ommaviy oferta');
  await wait(waiting('ommaviy_oferta'));
  await answer('ommaviy_oferta', { detail: 'Sinov: hujjat o‘qilmadi' }, 500);
  await wait('document.body.innerText.includes("Hujjatni yuklash imkoni bo‘lmadi")');
  assert.equal(await browser.evaluate(`${button('Qo‘llanmani Tahrirlash')}.disabled`), true, 'A failed document offers no editing');
  assert.equal(await browser.evaluate('docsQA.saves.length'), 1);
  assert.deepEqual(browser.errors, []);
  console.log('Documentation: late answers dropped, saves go to the open tab, failed documents are not editable.');
} finally {
  await browser?.close();
  await server?.close();
}
