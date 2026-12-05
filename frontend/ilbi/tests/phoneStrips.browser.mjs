import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser;
try {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: 'node_modules/.vite-phone-strips-qa', logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  browser = await launchBrowser({ width: 390, height: 800 });
  await browser.call('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/tests/browser/phoneStrips.html` });
  for (let i = 0; i < 200 && !(await browser.evaluate('window.stripsReady === true && getComputedStyle(document.querySelector("#tabs")).display === "flex"')); i++) await delay(40);
  const measure = id => browser.evaluate(`(() => {
    const strip = document.querySelector('#${id}');
    const items = [...strip.children].map(node => node.getBoundingClientRect());
    return {
      rows: new Set(items.map(box => Math.round(box.top))).size,
      scrolls: strip.scrollWidth > strip.clientWidth,
      insidePage: strip.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth,
      oneLineLabels: [...strip.children].every(node => node.getClientRects().length === 1 && node.getBoundingClientRect().height < 48),
      first: [...strip.children].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0].innerText.trim(),
    };
  })()`);

  // On a phone the tabs and the action buttons take one row each and scroll sideways; the page itself does not.
  assert.deepEqual(await measure('tabs'), { rows: 1, scrolls: true, insidePage: true, oneLineLabels: true, first: 'Ombor Qoldiqlari' });
  // The main action is the first button, so it is on screen without scrolling.
  assert.deepEqual(await measure('actions'), { rows: 1, scrolls: true, insidePage: true, oneLineLabels: true, first: '+ Tovar Kirimi' });
  assert.equal(await browser.evaluate('document.querySelector("#primary").getBoundingClientRect().right <= innerWidth'), true);
  // The last tab can be reached by scrolling the strip.
  await browser.evaluate('document.querySelector("#tabs").scrollLeft = 9999');
  await delay(100);
  assert.equal(await browser.evaluate('(() => { const last = document.querySelector("#tabs").lastElementChild.getBoundingClientRect(); return last.left >= 0 && last.right <= innerWidth; })()'), true);
  // A wide screen keeps the buttons in the order they are written, with nothing to scroll.
  await browser.resize(1280, 800);
  await delay(150);
  assert.deepEqual(await measure('tabs'), { rows: 1, scrolls: false, insidePage: true, oneLineLabels: true, first: 'Ombor Qoldiqlari' });
  assert.deepEqual(await measure('actions'), { rows: 1, scrolls: false, insidePage: true, oneLineLabels: true, first: 'Butun omborni Excelga yuklash' });
  assert.deepEqual(browser.errors, []);
  console.log('PASS page tabs and action buttons: one scrolling row each on a phone with the main action first, unchanged on a wide screen.');
} finally {
  if (browser) await browser.close();
  if (server) await server.close();
}
