import assert from 'node:assert/strict';
import { startPreview } from './previewHarness.mjs';

// Calendar periods and Excel files on the phone (synthetic design preview; no real shop data).
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const label = key => key.slice(8, 10) + '.' + key.slice(5, 7) + '.' + key.slice(0, 4);
const previous = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
const [from, to] = [previous + '-03', previous + '-18'];
const months = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const monthly = 'Oylik hisobot: ' + months[Number(previous.slice(5, 7)) - 1] + ' ' + previous.slice(0, 4);

const { browser, doc, waitFor, click, screenshot } = await startPreview('excel-va-sana-telefon-2026-12-06');
const text = expression => `${doc}.body.innerText.includes(${JSON.stringify(expression)})`;
const show = async testId => { await browser.evaluate(`${doc}.querySelector('[data-testid="${testId}"]').scrollIntoView({ block: 'start' })`); };
try {
  await click('Menyu', 'tab'); await click('Hisobotlar');
  await waitFor(text('Hisobot davri') + ' && ' + text('Savdo statistikasi'), 'reports with one period');
  await waitFor(text('Kunma-kun umumiy hisobot'), 'day by day report');
  await screenshot('01-hisobotlar-bitta-davr');

  await click('Hisobot davri: kalendardan tanlash');
  await waitFor(text('Sanalarni tanlang'), 'calendar sheet');
  await click('Oldingi oy');
  await click(label(from)); await click(label(to));
  await waitFor(text(label(from) + ' – ' + label(to) + ' · 16 kun'), 'picked days');
  await screenshot('02-kalendar-kunlar-tanlandi');
  await click('Tanlangan kunlarni qo‘llash');
  await waitFor(text('Davr hisoboti'), 'period report for the picked days');
  await waitFor('!' + text('Sanalarni tanlang') + ' && ' + text(label(from) + ' – ' + label(to) + ' · 16 kun'), 'the button shows the picked days');
  await show('period-report');
  await screenshot('03-davr-hisoboti-tanlangan-kunlar');

  await click('Hisobot davri: O‘tgan oy', 'radio');
  await waitFor(text(monthly), 'monthly report title');
  await show('period-report');
  await click('Excel: oylik hisobot');
  await waitFor(text('Excel faylini yuklash boshlandi'), 'monthly workbook download');
  await screenshot('04-oylik-hisobot-excel');

  await show('daily-summary');
  await waitFor(text('Excel: kunma-kun hisobot'), 'day by day Excel button');
  await screenshot('05-kunma-kun-excel');

  await browser.evaluate(`[...${doc}.querySelectorAll('div')].find(el => el.innerText === 'Saqlangan Z-hisobotlar').scrollIntoView({ block: 'start' })`);
  await waitFor(text('Excel: Z-hisobotlar') + ' && ' + text('oralig‘ida yopilgan smenalar'), 'Z-reports of the period');
  await screenshot('06-z-hisobotlar-davr-bilan');

  await click('Cheklar', 'tab');
  await waitFor(text('Savdolardan qidirish') + ' && ' + text('Barcha vaqt'), 'sales history with dates');
  await click('Sana: Shu oy', 'radio');
  const monthStart = today.slice(0, 8) + '01';
  await waitFor(text('Jami: 1 ta savdo · ' + (monthStart === today ? label(today) : label(monthStart) + ' – ' + label(today))), 'this month chosen');
  await screenshot('07-savdolar-sana-filtri');
  await click('Savdolarni Excelga olish');
  await waitFor(text('Savdolar Excelga') + ' && ' + text('Excel: tovarlar bilan'), 'sales Excel sheet');
  await click('Excel: tovarlar bilan');
  await waitFor(text('Excel faylini yuklash boshlandi'), 'sales lines workbook download');
  await screenshot('08-savdolar-excel');
  await click('Savdolar Excelgani yopish');

  await click('Menyu', 'tab'); await click('Kassa va smena');
  await waitFor(text('Kassa yozuvlari') + ` && Boolean(${doc}.querySelector('[aria-label="Excel: kirimlar"]'))`, 'cash entries with dates and Excel');
  await click('Yozuvlar sanasi: 7 kun', 'radio');
  // The chosen chip takes the brand border (react-native-web does not pass its checked state on as aria-checked).
  await waitFor(`getComputedStyle(${doc}.querySelector('[aria-label="Yozuvlar sanasi: 7 kun"]')).borderTopColor === 'rgb(142, 59, 235)' && ` + text('ta kirim'), 'cash entries for seven days');
  await screenshot('09-kassa-sana-va-excel');
  assert.deepEqual(browser.errors, []);
  console.log('PASS: one report period (presets and calendar days), period/monthly report and its Excel, day-by-day Excel, Z-reports of the period, sales and cash dates with the owner’s Excel. Synthetic design preview only.');
} finally { await browser.close(); }
