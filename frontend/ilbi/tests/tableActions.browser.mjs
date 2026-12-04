import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser;
try {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: 'node_modules/.vite-table-actions-qa', logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  browser = await launchBrowser({ width: 1440, height: 900 });
  await browser.call('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/tests/browser/tableActions.html` });
  for (let i = 0; i < 200 && !(await browser.evaluate('window.tablesReady === true && getComputedStyle(document.querySelector("#box")).overflowX === "auto"')); i++) await delay(40);
  const measure = () => browser.evaluate(`(() => {
    const box = document.querySelector('#box').getBoundingClientRect();
    const inside = node => { const rect = node.getBoundingClientRect(); return rect.right <= box.right + 0.5 && rect.left >= box.left; };
    const pinned = [...document.querySelectorAll('#table thead th:last-child, #table tbody tr:not(#empty) td:last-child')];
    return {
      scrolls: document.querySelector('#box').scrollWidth > document.querySelector('#box').clientWidth,
      pinnedInside: pinned.every(inside),
      buttonsInside: [...document.querySelectorAll('#table button')].every(inside),
      opaque: pinned.every(node => !/rgba\\(.*, 0\\)|transparent/.test(getComputedStyle(node).backgroundColor)),
      headMatchesRow: getComputedStyle(document.querySelector('#table thead th:last-child')).backgroundColor === getComputedStyle(document.querySelector('#table thead tr')).backgroundColor,
      firstColumnLeft: Math.round(document.querySelector('#table tbody td').getBoundingClientRect().left - box.left),
    };
  })()`);

  // The table is wider than its card: the actions stay at the right edge, on an opaque cell.
  assert.deepEqual(await measure(), { scrolls: true, pinnedInside: true, buttonsInside: true, opaque: true, headMatchesRow: true, firstColumnLeft: 0 });
  // Scrolled to the end, the other columns have moved under the pinned one.
  await browser.evaluate('document.querySelector("#box").scrollLeft = 9999');
  await delay(100);
  const scrolled = await measure();
  assert.equal(scrolled.pinnedInside && scrolled.buttonsInside, true);
  assert.ok(scrolled.firstColumnLeft < 0, 'The first column scrolled away');
  // A full-width "nothing found" row and a table without actions are left alone.
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("#empty td")).position'), 'static');
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("#plain-last")).position'), 'static');
  // Secondary labels give way to icons below a wide screen and return on one; the name stays for assistive tech.
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("[data-action=void] .action-label-wide")).display'), 'none');
  assert.equal(await browser.evaluate('document.querySelector("[data-action=void]").getAttribute("aria-label")'), 'Bekor qilish');
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("[data-action=receipt] span")).display') !== 'none', true);
  await browser.resize(1700, 900);
  await delay(150);
  assert.notEqual(await browser.evaluate('getComputedStyle(document.querySelector("[data-action=void] .action-label-wide")).display'), 'none');
  // Phones and small tablets keep the plain sideways scroll: a pinned column would crowd out the rest.
  await browser.resize(800, 900);
  await delay(150);
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("#table tbody td:last-child")).position'), 'static');
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("#table thead th:last-child")).position'), 'static');
  await browser.resize(1440, 900);
  await delay(150);
  // Dark theme keeps the pinned cells opaque.
  await browser.evaluate('document.documentElement.setAttribute("data-theme", "dark")');
  await delay(150);
  assert.equal((await measure()).opaque, true);
  assert.deepEqual(browser.errors, []);
  console.log('PASS table actions: pinned inside the card while the table scrolls, opaque in both themes, empty rows and plain tables untouched, labels by width, no pinning below 1024 px.');
} finally {
  if (browser) await browser.close();
  if (server) await server.close();
}
