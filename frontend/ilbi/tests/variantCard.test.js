// Product card (F-28, F-14) and label scales (F-07): the form's rules, the payload, the pack
// arithmetic, the till's transfer price and weight, and the scale barcode the settings show.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addQuantity, cardPayload, cardProblems, ean13Check, formFromCard, packLabel, packQuantity, parseBarcodeList,
  parsePrefixes, scaleBarcode, scaleQuantityOf, transferPriceOf,
} from '../src/utils/variantCard.js';

const tea = { id: 72, unit: 'dona', barcode: '4780000000011' };
const cheese = { id: 71, unit: 'kg', barcode: '' };

test('barcodes: one per line or comma, trimmed, no repeats, order kept', () => {
  assert.deepEqual(parseBarcodeList(' A1 \nB2,A1;;\n  C3 '), ['A1', 'B2', 'C3']);
  assert.deepEqual(parseBarcodeList(''), []);
});

test('an empty card reads as an empty form and sends nothing odd', () => {
  const form = formFromCard(null);
  assert.deepEqual(cardProblems(form, tea), []);
  assert.deepEqual(cardPayload(form), {
    article: '', season: '', is_marked: false, is_weighted: false, plu: null, pack_name: '', pack_size: null,
    price_transfer: null, extra_barcodes: [],
  });
});

test('a saved card round-trips through the form', () => {
  const card = { article: 'A-1', season: 'qish', is_marked: true, is_weighted: true, plu: 123, pack_name: 'quti', pack_size: '12.000',
    price_transfer: '0.00', extra_barcodes: ['X', 'Y'] };
  const form = formFromCard(card);
  assert.equal(form.pack_size, '12');
  assert.equal(form.price_transfer, '0', 'A zero transfer price is a price, not "none"');
  assert.deepEqual(cardPayload(form), { ...card, pack_size: '12', price_transfer: '0' });
});

test('the form refuses what the server would', () => {
  const base = formFromCard(null);
  assert.match(cardProblems({ ...base, is_weighted: true, plu: '5' }, tea).join(), /kilogramm/);
  assert.match(cardProblems({ ...base, is_weighted: true, plu: '' }, cheese).join(), /PLU/);
  assert.match(cardProblems({ ...base, is_weighted: true, plu: '1000000' }, cheese).join(), /PLU/);
  assert.deepEqual(cardProblems({ ...base, is_weighted: true, plu: '123' }, cheese), []);
  assert.match(cardProblems({ ...base, pack_name: 'quti' }, tea).join(), /birga/);
  assert.match(cardProblems({ ...base, pack_name: 'quti', pack_size: '1.5' }, tea).join(), /butun/);
  assert.deepEqual(cardProblems({ ...base, pack_name: 'qop', pack_size: '2.5' }, cheese), []);
  assert.match(cardProblems({ ...base, barcodes: tea.barcode }, tea).join(), /Asosiy/);
  assert.match(cardProblems({ ...base, barcodes: 'bo sh' }, tea).join(), /bo‘la olmaydi/);
  assert.match(cardProblems({ ...base, barcodes: Array.from({ length: 21 }, (_, i) => `C${i}`).join('\n') }, tea).join(), /20/);
  // Taking the scale flag off drops the PLU from what is sent.
  assert.equal(cardPayload({ ...base, is_weighted: false, plu: '123' }).plu, null);
});

test('packs: label and how many units they hold', () => {
  assert.equal(packLabel({ pack_name: 'quti', pack_size: '12.000' }), 'quti × 12');
  assert.equal(packLabel({ pack_name: '', pack_size: '12' }), '');
  assert.equal(packQuantity('3', { pack_size: '12' }), 36);
  assert.equal(packQuantity('0.5', { pack_size: '2.5' }), 1.25);
  assert.equal(packQuantity('', { pack_size: '12' }), null);
});

test('the till: transfer price only when the card names one, weight only from a scale code', () => {
  assert.equal(transferPriceOf({ card: { price_transfer: '11000.00' } }), 11000);
  assert.equal(transferPriceOf({ card: { price_transfer: '0.00' } }), 0);
  assert.equal(transferPriceOf({ card: { price_transfer: null } }), null);
  assert.equal(transferPriceOf({ card: null }), null);
  assert.equal(scaleQuantityOf({ scale_quantity: '1.250' }), 1.25);
  assert.equal(scaleQuantityOf({ scale_quantity: null }), null);
  assert.equal(addQuantity(0.1, 0.2), 0.3);
  assert.equal(addQuantity('1.25', 0.5), 1.75);
});

test('scale barcodes: prefixes and the EAN-13 a scale prints', () => {
  assert.deepEqual(parsePrefixes('20, 21 20'), ['20', '21']);
  assert.deepEqual(parsePrefixes(''), []);
  assert.equal(parsePrefixes('2'), null);
  assert.equal(ean13Check('400638133393'), 1); // a well-known EAN-13: 4006381333931
  const code = scaleBarcode('20', 5, 123, 1250);
  assert.equal(code, `200012301250${ean13Check('200012301250')}`);
  assert.equal(code.length, 13);
  assert.equal(scaleBarcode('21', 4, 123, 2500).slice(0, 12), '210123002500');
  assert.equal(scaleBarcode('2', 5, 1), '');
  assert.equal(scaleBarcode('20', 4, 12345), '', 'A PLU longer than its digits cannot be printed');
});
