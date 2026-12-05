import assert from 'node:assert/strict';
import { startPreview } from './previewHarness.mjs';

const { browser, doc, waitFor, click, fill, screenshot } = await startPreview('stocktake-2026-12-05');
const page = `${doc}.body.innerText`;
const codeField = 'Shtrix-kod (qo‘l skaneri yoki klaviatura)';
try {
  await click('Menyu', 'tab'); await click('Inventarizatsiya');
  await waitFor(`${page}.includes('IN-000012') && ${page}.includes('Yakunlanmoqda') && ${page}.includes('2 ta tovar sanaldi')`, 'open stocktakes');
  assert.equal(await browser.evaluate(`${doc}.querySelector('[aria-label="IN-000011: sanashni boshlash"]').getAttribute('aria-disabled')`), 'true', 'a stocktake being completed cannot be opened');
  await screenshot('01-ochiq-inventarizatsiyalar');

  await click('IN-000012: sanashni boshlash');
  await waitFor(`${page}.includes('Men sanaganlar (0)') && ${page}.includes('Kategoriya: Oziq-ovqat · Oylik sanoq')`, 'counting view without lines of another counter');
  await click('Kamera bilan sanash');
  await waitFor(`${page}.includes('har biri sanoqqa 1 qo‘shadi') && ${page}.includes('Sanashni to‘xtatish')`, 'continuous camera screen');
  await screenshot('02-kamera-bilan-sanash');
  await click('Sanashni to‘xtatish');
  await waitFor(`!${page}.includes('Sanashni to‘xtatish')`, 'camera closed');

  // A hand scanner types the code and presses Enter; here the button does the same.
  await fill(codeField, '4780000000001'); await click('Kod bo‘yicha +1');
  await waitFor(`${page}.includes('Sut 1 L: 1 dona sanaldi.')`, 'first count');
  await click('+1');
  await waitFor(`${page}.includes('Sut 1 L: 2 dona sanaldi.')`, 'plus one');
  await fill('Aniq soni', '47'); await click('Sonini yozish');
  await waitFor(`${page}.includes('Sut 1 L: 47 dona sanaldi.') && ${page}.includes('Men sanaganlar (1)') && ${page}.includes('Tizimda: 50 dona · Farq: -3')`, 'exact count in own list');
  await screenshot('03-sanash-va-farq');

  await fill(codeField, '0000000000000'); await click('Kod bo‘yicha +1');
  await waitFor(`${page}.includes('Bu shtrix-kod bo‘yicha tovar topilmadi: 0000000000000')`, 'unknown code');
  await fill('Aniq soni', '2.5'); await click('Sonini yozish');
  await waitFor(`${page}.includes('“Dona” tovar soni butun bo‘lishi kerak.')`, 'half a piece refused before sending');
  assert.ok(await browser.evaluate(`${page}.includes('Sut 1 L: 47 dona sanaldi.') || ${page}.includes('47 dona')`), 'the count stays 47');
  await screenshot('04-xato-kod-va-yarim-dona');

  await click('Sut 1 L: sanoqdan olib tashlash');
  await waitFor(`${page}.includes('“Sut 1 L” sanalmagan holatga qaytadi')`, 'remove sheet');
  await click('Olib tashlash');
  await waitFor(`${page}.includes('Sut 1 L sanoqdan olib tashlandi.') && ${page}.includes('Men sanaganlar (0)')`, 'own line removed');
  await click('Orqaga');
  await waitFor(`${page}.includes('IN-000012') && ${page}.includes('2 ta tovar sanaldi')`, 'list counts the other counter only');
  assert.deepEqual(browser.errors, []);
  console.log('PASS: phone stocktake counting: open list, completing stocktake locked, continuous camera screen, hand-scanner code +1, +1, exact 47 with difference -3, unknown code, half-piece refusal, own-line removal. Synthetic design preview; no server stock changed.');
} finally { await browser.close(); }
