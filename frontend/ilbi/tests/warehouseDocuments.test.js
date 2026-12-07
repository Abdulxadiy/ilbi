import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LINES, addVariant, decimalInput, editorSnapshot, editorTotals, hasNewPrices, isPlainLineOf, lineFromServer, lineFromVariant,
  linePayload, lineProblems, lineSalePrice, moneyText, serverTotalsText, totalsText, withLastCost,
} from '../src/components/inventory/documents/documentModel.js';

const plain = text => text.replace(/ /g, ' ');
const variant = { id: 51, product_name: 'Qoralama mahsuloti', name: 'Standart', sku: 'SKU-51', barcode: '00051', unit: 'dona', currency: 'UZS', stock_quantity: '4.000', price_recommended: '10000.00' };
const kilo = { ...variant, id: 52, product_name: 'Guruch', unit: 'kg', barcode: '00052' };

test('typed amounts accept spaces and a comma, and refuse anything else', () => {
  assert.equal(decimalInput('1 234,5'), '1234.5');
  assert.equal(decimalInput('12.75'), '12.75');
  assert.equal(decimalInput('-3'), '');
  assert.equal(decimalInput('1e3'), '');
  assert.equal(decimalInput('abc'), '');
});

test('scanning the same product again adds one to its line instead of a new row', () => {
  let state = addVariant([], variant, 'intake');
  assert.equal(state.added, true);
  state = addVariant(state.lines, variant, 'intake');
  assert.equal(state.added, false);
  assert.equal(state.lines.length, 1);
  assert.equal(state.lines[0].quantity, '2');
  // A line with its own batch code is a separate lot: the next scan opens a new row.
  const lot = [{ ...state.lines[0], batchCode: 'P-7' }];
  assert.equal(isPlainLineOf(lot[0], variant.id), false);
  const next = addVariant(lot, variant, 'intake');
  assert.equal(next.added, true);
  assert.equal(next.lines.length, 2);
  // A row made outside a state updater is the one appended, so the updater stays pure.
  const fresh = lineFromVariant(kilo, 'intake');
  assert.equal(addVariant(next.lines, kilo, 'intake', fresh).lines.at(-1), fresh);
  assert.equal(addVariant([fresh], kilo, 'intake', lineFromVariant(kilo, 'intake')).lines.length, 1);
});

test('the last purchase price fills a new intake line but never overwrites a typed one', () => {
  const { lines, key } = addVariant([], variant, 'intake');
  assert.equal(lines[0].costPrice, '');
  const filled = withLastCost(lines, key, '5000.00', 'intake');
  assert.equal(filled[0].costPrice, '5000');
  const typed = withLastCost([{ ...lines[0], costPrice: '4800' }], key, '5000.00', 'intake');
  assert.equal(typed[0].costPrice, '4800');
  const out = addVariant([], variant, 'write_off');
  assert.equal(withLastCost(out.lines, out.key, '5000.00', 'write_off')[0].estimatedCost, '5000.00');
  assert.equal(withLastCost(lines, key, null, 'intake'), lines);
});

test('payloads carry only the fields each kind accepts', () => {
  const intake = { ...lineFromVariant(variant, 'intake'), quantity: '3', costPrice: '5000', batchCode: ' P-1 ', expiresOn: '2027-01-31', note: ' ok ' };
  assert.deepEqual(linePayload(intake, 'intake'), {
    product_variant_id: 51, quantity: '3', note: 'ok', cost_price: '5000', batch_code: 'P-1', expires_on: '2027-01-31',
  });
  const writeOff = { ...lineFromVariant(variant, 'write_off'), batchId: '9' };
  assert.deepEqual(linePayload(writeOff, 'write_off'), { product_variant_id: 51, quantity: '1', note: '', batch_id: 9, reason: 'damaged' });
  const back = lineFromVariant(variant, 'supplier_return');
  assert.deepEqual(linePayload(back, 'supplier_return'), { product_variant_id: 51, quantity: '1', note: '', batch_id: null });
});

test('a purchase price the user cannot see stays as saved unless they type a new one', () => {
  const saved = lineFromServer({ id: 8, product_variant: 51, product_name: 'Qoralama mahsuloti', unit: 'dona', currency: 'UZS', quantity: '2.000' });
  assert.equal(saved.costHidden, true);
  const untouched = linePayload(saved, 'intake');
  assert.equal(untouched.id, 8);
  assert.equal('cost_price' in untouched, false);
  assert.equal(linePayload({ ...saved, costPrice: '4100' }, 'intake').cost_price, '4100');
  const visible = lineFromServer({ id: 9, product_variant: 51, product_name: 'X', unit: 'dona', currency: 'UZS', quantity: '1', cost_price: null });
  assert.equal(visible.costHidden, false);
  assert.equal(linePayload(visible, 'intake').cost_price, null);
});

test('problems are found before a round trip', () => {
  const half = { ...lineFromVariant(variant, 'intake'), quantity: '1.5', costPrice: '10' };
  assert.match(lineProblems([half], 'intake')[0].message, /butun son/);
  const rice = { ...lineFromVariant(kilo, 'intake'), quantity: '1.5', costPrice: '10' };
  assert.deepEqual(lineProblems([rice], 'intake'), []);
  const noCost = lineFromVariant(variant, 'intake');
  assert.deepEqual(lineProblems([noCost], 'intake'), [], 'A draft may wait for its prices');
  assert.match(lineProblems([noCost], 'intake', { completing: true })[0].message, /kirim narxini/);
  assert.deepEqual(lineProblems([{ ...noCost, costHidden: true }], 'intake', { completing: true }), [], 'A hidden saved price is the server’s to check');
  assert.match(lineProblems([], 'intake', { completing: true })[0].message, /kamida bitta/);
  assert.match(lineProblems([{ ...noCost, quantity: '' }], 'intake')[0].message, /miqdorni/);
  const many = Array.from({ length: MAX_LINES + 1 }, () => ({ ...noCost, costPrice: '1' }));
  assert.match(lineProblems(many, 'intake')[0].message, /500 ta qator/);
});

test('totals are summed in tiyin per currency, so fractions never drift', () => {
  const lines = [
    { ...lineFromVariant(kilo, 'intake'), quantity: '0.1', costPrice: '0.1', salePrice: '0.2' },
    { ...lineFromVariant(kilo, 'intake'), quantity: '0.2', costPrice: '0.1', salePrice: '0.2' },
    { ...lineFromVariant(variant, 'intake'), quantity: '3', costPrice: '1500.50', salePrice: '2000' },
    { ...lineFromVariant({ ...variant, currency: 'USD' }, 'intake'), quantity: '2', costPrice: '7.35', salePrice: '10' },
  ];
  const totals = editorTotals(lines, 'intake');
  assert.deepEqual(totals.cost, { UZS: 450153, USD: 1470 });
  assert.deepEqual(totals.sale, { UZS: 600006, USD: 2000 });
  assert.deepEqual(totals.profit, { UZS: 149853, USD: 530 });
  assert.equal(plain(totalsText(totals.cost)), '4 501,53 UZS · $14.70');
  // One line without a price: the sum is partial and no profit is promised.
  const partial = editorTotals([...lines, lineFromVariant(variant, 'intake')], 'intake');
  assert.equal(partial.costKnown, false);
  assert.equal(partial.profit, null);
  assert.equal(editorTotals(lines, 'write_off').profit, null);
});

test('money reads the same as every other page', () => {
  assert.equal(plain(moneyText(1657600000, 'UZS')), '16 576 000 UZS');
  assert.equal(moneyText(125000, 'USD'), '$1,250.00');
  assert.equal(plain(serverTotalsText({ UZS: '1500.00', USD: '2.50' })), '1 500 UZS · $2.50');
  assert.equal(serverTotalsText({}), '—');
});

test('the unsaved-changes check ignores row keys and sees every real edit', () => {
  const header = { supplierId: '', invoiceNumber: '', invoiceDate: '', note: '' };
  const first = [lineFromVariant(variant, 'intake')];
  const same = first.map(line => ({ ...line, key: 'another-key' }));
  assert.equal(editorSnapshot(header, first, 'intake'), editorSnapshot(header, same, 'intake'));
  assert.notEqual(editorSnapshot(header, first, 'intake'), editorSnapshot({ ...header, note: 'x' }, first, 'intake'));
  assert.notEqual(editorSnapshot(header, first, 'intake'), editorSnapshot(header, [{ ...first[0], quantity: '2' }], 'intake'));
});

test('an intake line carries new sale prices only for those who may change prices', () => {
  const line = { ...lineFromVariant({ ...variant, price_min: '9000.00', price_partner: '8500.00' }, 'intake'), costPrice: '8000' };
  line.newPrices = { price_recommended: '12000', price_min: '', price_partner: '' };
  const withPrices = linePayload(line, 'intake', { prices: true });
  assert.deepEqual(
    [withPrices.new_price_recommended, withPrices.new_price_min, withPrices.new_price_partner],
    ['12000', null, null],
  );
  // Without the right the keys are left out, so the server keeps the prices already saved.
  const clerk = linePayload(line, 'intake');
  assert.equal('new_price_recommended' in clerk, false);
  // Other documents never send them.
  assert.equal('new_price_recommended' in linePayload({ ...line, batchId: '' }, 'write_off', { prices: true }), false);
  assert.equal(hasNewPrices(line), true);
  assert.equal(hasNewPrices(lineFromVariant(variant, 'intake')), false);
});

test('a saved intake line shows the product price now and the new one apart', () => {
  const line = lineFromServer({
    id: 3, product_variant: 51, product_name: 'Qoralama mahsuloti', variant_name: 'Standart', unit: 'dona', currency: 'UZS',
    quantity: '5.000', cost_price: '8000.00', sale_price: '13500.00', current_price_recommended: '12000.00',
    current_price_min: '10000.00', current_price_partner: '9000.00', new_price_recommended: '13500.00',
    new_price_min: null, new_price_partner: null,
  });
  assert.equal(line.salePrice, '12000.00');
  assert.deepEqual(line.newPrices, { price_recommended: '13500', price_min: '', price_partner: '' });
  assert.equal(lineSalePrice(line), '13500');
  assert.equal(lineSalePrice({ ...line, newPrices: { ...line.newPrices, price_recommended: '' } }), '12000.00');
  // The sale sum follows the new price, as on the server.
  assert.deepEqual(editorTotals([line], 'intake').sale, { UZS: 6750000 });
  assert.deepEqual(editorTotals([line], 'intake').profit, { UZS: 2750000 });
  // Editing other fields keeps it in the payload, so nothing is lost on save.
  assert.equal(linePayload(line, 'intake', { prices: true }).new_price_recommended, '13500');
  assert.match(editorSnapshot({}, [line], 'intake'), /"new_price_recommended":"13500"/);
});

test('new prices: a minimum above the price, and two lines of one product with different prices', () => {
  const base = { ...lineFromVariant({ ...variant, price_min: '9000.00', price_partner: '8000.00' }, 'intake'), costPrice: '8000' };
  const high = { ...base, newPrices: { price_recommended: '', price_min: '11000', price_partner: '' } };
  assert.match(plain(lineProblems([high], 'intake')[0].message), /minimal narx \(11 000 UZS\) sotuv narxidan \(10 000 UZS\) yuqori\. Minimal narxni ham yozing\./);
  assert.equal(lineProblems([high], 'intake')[0].field, 'priceMin');
  const fine = { ...base, newPrices: { price_recommended: '12000', price_min: '11000', price_partner: '' } };
  assert.deepEqual(lineProblems([fine], 'intake'), []);
  const lot = { ...fine, key: 'lot', batchCode: 'P-2', newPrices: { ...fine.newPrices, price_recommended: '12500' } };
  assert.match(lineProblems([fine, lot], 'intake')[0].message, /boshqa qatorida yangi narx boshqacha/);
  const same = { ...lot, newPrices: { ...fine.newPrices, price_recommended: '12000.00' } };
  assert.deepEqual(lineProblems([fine, same], 'intake'), []);
  // A second lot without its own prices takes the first line's.
  const plainLot = { ...lot, newPrices: { price_recommended: '', price_min: '', price_partner: '' } };
  assert.deepEqual(lineProblems([fine, plainLot], 'intake'), []);
});
