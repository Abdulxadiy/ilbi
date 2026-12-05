import test from 'node:test';
import assert from 'node:assert/strict';
import {
  categoryOptions, completionMinutes, countsQuery, createPayload, differenceText, differenceTone, importResultText,
  moneyMapText, newOperationKey, parseCount, quantityText, scopeText,
} from '../src/components/inventory/stocktake/stocktakeModel.js';
import { documentPath } from '../src/components/inventory/documents/documentModel.js';

const plain = text => text.replace(/[  ]/g, ' ');

test('differences read as shortage, surplus or equal, in thousandths', () => {
  assert.equal(differenceText('-2.000'), '-2');
  assert.equal(differenceText('0.250'), '+0,25');
  assert.equal(differenceText('0.0004'), '0');
  assert.equal(differenceText(null), '0');
  assert.deepEqual(['-0.001', '0.000', '3'].map(differenceTone), ['shortage', 'equal', 'surplus']);
  assert.equal(plain(quantityText('1250.500', 'kg')), '1 250,5 kg');
  assert.equal(quantityText(0), '0');
});

test('a typed count is a plain non-negative number; pieces are whole', () => {
  assert.deepEqual(parseCount('12'), { value: '12' });
  assert.deepEqual(parseCount(' 1 250 '), { value: '1250' });
  assert.deepEqual(parseCount('0'), { value: '0' });
  assert.deepEqual(parseCount('0,375', 'kg'), { value: '0.375' });
  assert.match(parseCount('').error, /kiriting/);
  assert.match(parseCount('-1').error, /musbat/);
  assert.match(parseCount('1.2345', 'kg').error, /3 ta kasr/);
  assert.match(parseCount('abc').error, /musbat/);
  assert.match(parseCount('2.5', 'dona').error, /butun/);
  assert.deepEqual(parseCount('2.000', 'dona'), { value: '2.000' });
  assert.match(parseCount('100000000', 'kg').error, /katta/);
});

test('the counted lines query sends only what differs from the defaults', () => {
  assert.deepEqual(countsQuery({}), { page: 1, page_size: 50 });
  assert.deepEqual(countsQuery({ page: 3, search: '  sut ', difference: 'shortage', ordering: 'name', mine: true }), {
    page: 3, page_size: 50, search: 'sut', difference: 'shortage', ordering: 'name', mine: 'true',
  });
});

test('a new stocktake covers the whole shop, one category or one supplier', () => {
  assert.deepEqual(createPayload({ note: '  oylik ' }), { kind: 'stocktake', note: 'oylik' });
  assert.deepEqual(createPayload({ scope: 'category', categoryId: '7' }), { kind: 'stocktake', note: '', scope_category_id: 7 });
  assert.deepEqual(createPayload({ scope: 'supplier', supplierId: '3', categoryId: '7' }), { kind: 'stocktake', note: '', scope_supplier_id: 3 });
  assert.deepEqual(createPayload({ scope: 'category', categoryId: '' }), { kind: 'stocktake', note: '' });
});

test('the part of the shop names the supplier only for those who may see it', () => {
  assert.equal(scopeText({ scope_label: 'Kategoriya: Sut' }), 'Kategoriya: Sut');
  assert.equal(scopeText({ scope_label: 'Bitta ta’minotchi tovarlari', scope_supplier_name: 'Nestle' }), 'Ta’minotchi: Nestle');
  assert.equal(scopeText({ scope_label: 'Bitta ta’minotchi tovarlari' }), 'Bitta ta’minotchi tovarlari');
  assert.equal(scopeText({}), 'Barcha tovarlar');
});

test('money per currency, results and minutes', () => {
  assert.equal(plain(moneyMapText({ UZS: '-15500.00', USD: '0.00' })), '-15 500 UZS');
  assert.equal(moneyMapText({}), '—');
  assert.equal(moneyMapText(null), '—');
  assert.equal(importResultText({ added: 2, updated: 1 }), 'Fayldan yozildi: 2 ta yangi tovar, 1 ta tovarning soni yangilandi.');
  assert.equal(importResultText({}), 'Fayldan yangi narsa yozilmadi.');
  assert.equal(completionMinutes(301), 1);
  assert.equal(completionMinutes(4000), 3);
});

test('operation keys are v4 UUIDs even without randomUUID (plain http)', () => {
  const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(newOperationKey(), shape);
  const fallback = newOperationKey({ getRandomValues: bytes => bytes.fill(255) });
  assert.equal(fallback, 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.match(newOperationKey({}), shape);
  assert.notEqual(newOperationKey({}), newOperationKey({}));
});

test('categories are listed as a tree, children under their parent', () => {
  const options = categoryOptions([
    { id: 3, name: 'Qatiq', parent: 1 },
    { id: 1, name: 'Sut mahsulotlari', parent: null },
    { id: 2, name: 'Ichimliklar', parent: null },
    { id: 4, name: 'Ayron', parent: 1 },
    { id: 5, name: 'Yetim', parent: 99 },
  ]);
  assert.deepEqual(options.map(option => [option.value, plain(option.label)]), [
    ['2', 'Ichimliklar'],
    ['1', 'Sut mahsulotlari'],
    ['4', '  └ Ayron'],
    ['3', '  └ Qatiq'],
    ['5', 'Yetim'],
  ]);
  assert.deepEqual(categoryOptions(null), []);
});

test('a stocktake opens on its own page; other documents in the editor', () => {
  assert.equal(documentPath('stocktake', 12), '/inventory/stocktakes/12');
  assert.equal(documentPath('stocktake'), '/inventory/stocktakes/new');
  assert.equal(documentPath('intake', 5), '/inventory/documents/5');
  assert.equal(documentPath('write_off'), '/inventory/documents/new/write_off');
});
