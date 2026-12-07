// Bundles (F-12): the recipe form's rules, what one bundle costs, how many can be made, and
// what a bundle document sends. The point of each test is that nothing is lost or invented.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildableFromLines, formFrom, formLineFromVariant, quantityInput, recipeCost, recipeFormCheck, recipeText,
} from '../src/utils/bundles.js';
import { KINDS, isBundleKind, linePayload, lineProblems, lineFromVariant } from '../src/components/inventory/documents/documentModel.js';

const line = (variantId, quantity, unit = 'dona', extra = {}) => ({
  key: `line-${variantId}`, variantId, name: `Tovar ${variantId}`, unit, quantity, stock: null, cost: null, ...extra,
});

test('a recipe needs at least one component, each with a real quantity', () => {
  assert.equal(recipeFormCheck({ lines: [] }).error, 'To‘plam tarkibida kamida bitta tovar bo‘lishi kerak.');
  assert.match(recipeFormCheck({ lines: [line(1, '0')] }).error, /0 dan katta/);
  assert.match(recipeFormCheck({ lines: [line(1, '')] }).error, /0 dan katta/);
  assert.match(recipeFormCheck({ lines: [line(1, '200000')] }).error, /juda katta/);
});

test('a piece cannot be a fraction, but a weighed component can', () => {
  assert.match(recipeFormCheck({ lines: [line(1, '1.5')] }).error, /butun son/);
  assert.equal(recipeFormCheck({ lines: [line(1, '1.5', 'kg')] }).error, undefined);
});

test('the same component twice, and a bundle inside itself, are refused', () => {
  assert.match(recipeFormCheck({ lines: [line(1, '1'), line(1, '2')] }).error, /allaqachon bor/);
  assert.match(recipeFormCheck({ lines: [line(7, '1')] }, { bundleId: 7 }).error, /o‘z tarkibiga/);
  assert.equal(recipeFormCheck({ lines: [line(7, '1')] }, { bundleId: 8 }).error, undefined);
});

test('the body carries the components with their quantities, and whether the recipe runs', () => {
  const checked = recipeFormCheck({ note: ' sovg‘a ', isActive: false, lines: [line(1, '2'), line(2, '4')] });
  assert.deepEqual(checked.payload, {
    note: ' sovg‘a ',
    is_active: false,
    lines: [{ product_variant: 1, quantity: '2' }, { product_variant: 2, quantity: '4' }],
  });
});

test('one bundle costs the sum of its components, and nothing when one cost is unknown', () => {
  const known = [line(1, '2', 'dona', { cost: '2000' }), line(2, '4', 'dona', { cost: '5000' })];
  assert.equal(recipeCost(known), 2400000); // 24 000 so'm in tiyin
  assert.equal(recipeCost([...known, line(3, '1')]), null);
  // A weighed component counts by its weight, to the tiyin.
  assert.equal(recipeCost([line(1, '0.25', 'kg', { cost: '40000' })]), 1000000);
});

test('how many can be made is decided by the shortest component', () => {
  assert.equal(buildableFromLines([
    line(1, '2', 'dona', { stock: '100' }),
    line(2, '4', 'dona', { stock: '100' }),
  ]), 25);
  assert.equal(buildableFromLines([line(1, '2', 'dona', { stock: '1' })]), 0);
  assert.equal(buildableFromLines([]), 0);
  // A component with no stock row at all means none can be made.
  assert.equal(buildableFromLines([line(1, '1', 'dona', { stock: null })]), 0);
});

test('the recipe reads as a sentence, and an empty one says so', () => {
  assert.equal(
    recipeText({ components: [{ quantity: '2.000', unit: 'dona', name: 'Choy' }, { quantity: '4.000', unit: 'dona', name: 'Piyola' }] }),
    '2 dona Choy + 4 dona Piyola',
  );
  assert.equal(recipeText({ components: [] }), 'Tarkibi kiritilmagan');
  assert.equal(recipeText(null), 'Tarkibi kiritilmagan');
});

test('the form is filled from what the server sent, and from a product just picked', () => {
  const form = formFrom({
    note: 'izoh', is_active: true,
    components: [{ variant: 5, name: 'Choy', unit: 'dona', quantity: '2.000', stock: '40.000', cost_price: '2000.00' }],
  });
  assert.equal(form.note, 'izoh');
  assert.deepEqual(form.lines[0], {
    key: 'line-5', variantId: 5, name: 'Choy', unit: 'dona', sku: '', quantity: '2', stock: '40.000', cost: '2000.00',
  });
  const picked = formLineFromVariant({ id: 9, product_name: 'Piyola', name: 'Standart', unit: 'dona', sku: '000009' });
  assert.equal(picked.name, 'Piyola');
  assert.equal(picked.quantity, '1');
  // A named variant keeps its name beside the product's.
  assert.equal(formLineFromVariant({ id: 9, product_name: 'Piyola', name: 'Katta' }).name, 'Piyola (Katta)');
});

test('a typed quantity accepts only a plain number', () => {
  assert.equal(quantityInput('1 234,5'), '1234.5');
  assert.equal(quantityInput('-3'), '');
  assert.equal(quantityInput('abc'), '');
  assert.equal(quantityInput(''), '');
});

test('both bundle documents are known kinds, and only they are bundles', () => {
  assert.equal(KINDS.assemble.permission, 'inventory.adjust_stock');
  assert.equal(KINDS.disassemble.permission, 'inventory.adjust_stock');
  assert.ok(isBundleKind('assemble') && isBundleKind('disassemble'));
  assert.ok(!isBundleKind('intake') && !isBundleKind('write_off') && !isBundleKind('stocktake'));
});

test('a bundle document takes one line and a whole count', () => {
  const bundle = lineFromVariant({ id: 3, product_name: 'Sovg‘a', unit: 'dona' }, 'assemble');
  const two = [bundle, lineFromVariant({ id: 4, product_name: 'Choy', unit: 'dona' }, 'assemble')];
  assert.match(lineProblems(two, 'assemble')[0].message, /bitta qator/);
  assert.match(lineProblems([{ ...bundle, quantity: '1.5' }], 'assemble')[0].message, /butun son/);
  assert.equal(lineProblems([bundle], 'assemble').length, 0);
  // Completing with nothing chosen asks for the bundle, not for "add a product".
  assert.match(lineProblems([], 'assemble', { completing: true })[0].message, /To‘plamni tanlang/);
});

test('an assembly chooses no batch; taking apart may name one', () => {
  const bundle = { ...lineFromVariant({ id: 3, product_name: 'Sovg‘a', unit: 'dona' }, 'assemble'), batchId: '77' };
  assert.equal(linePayload(bundle, 'assemble').batch_id, null);
  assert.equal(linePayload(bundle, 'disassemble').batch_id, 77);
  // Neither carries a reason or a new sale price: those belong to other documents.
  assert.equal(linePayload(bundle, 'assemble').reason, undefined);
  assert.equal(linePayload(bundle, 'disassemble').new_price_min, undefined);
});
