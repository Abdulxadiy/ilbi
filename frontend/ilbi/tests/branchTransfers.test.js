import assert from 'node:assert/strict';
import test from 'node:test';

import { getNavigation } from '../src/components/layout/navigation.js';
import { documentTitle, pageInfo } from '../src/components/layout/pageInfo.js';
import { scorePlace } from '../src/utils/platformSearch.js';
import {
  NEW_CATEGORY, addToDraft, categoryChoices, dispatchBody, parseQuantity, quantityProblem, receiveBody,
  receiveProblems, receiveRows, receiveSummary, transferActions, transferAmount,
} from '../src/components/inventory/transfers/transferModel.js';

// "Filialga o‘tkazish": goods sent between the owner's own shops have a menu row of their own,
// shown to whoever may send them (the same rule as the phone app).
const shops = count => Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `Do‘kon ${index + 1}`, is_owner: true }));
const rowFor = (user, { isOwner = false, isAdmin = false, isDeputy = false } = {}) =>
  getNavigation({ user, isOwner, isAdmin, isDeputy }).find(item => item.to === '/inventory/transfers');

test('the owner with two or more shops gets the row, next to Ombor', () => {
  const owner = { id: 1, role: 'owner', permissions: ['*'], tenants: shops(3) };
  const items = getNavigation({ user: owner, isOwner: true, isAdmin: false });
  const row = items.find(item => item.to === '/inventory/transfers');
  assert.ok(row);
  assert.equal(row.label, 'Filialga o‘tkazish');
  assert.equal(row.group, 'stock');
  const paths = items.map(item => item.to);
  assert.equal(paths.indexOf('/inventory/transfers'), paths.indexOf('/inventory') + 1, 'right under Ombor');
});

test('nobody gets a row that leads nowhere', () => {
  assert.equal(rowFor({ id: 1, role: 'owner', permissions: ['*'], tenants: shops(1) }, { isOwner: true }), undefined, 'one shop: nowhere to send');
  assert.equal(rowFor({ id: 2, role: 'staff', permissions: ['sales.add_sale'], tenants: shops(1) }), undefined, 'a cashier without the right');
  assert.equal(rowFor({ id: 3, role: 'platform_admin', permissions: ['*'], tenants: [] }, { isAdmin: true }), undefined, 'the administrator has no shop');
});

test('staff with the transfer right and the deputy get it with one shop of their own', () => {
  assert.ok(rowFor({ id: 4, role: 'staff', permissions: ['inventory.transfer_stock'], tenants: shops(1) }));
  assert.ok(rowFor({ id: 5, role: 'staff', permissions: ['*'], tenants: shops(1) }, { isOwner: true, isDeputy: true }));
});

test('the words people use find it: o‘tkazma, filial, transfer, ko‘chirish, jo‘natish', () => {
  const row = rowFor({ id: 1, role: 'owner', permissions: ['*'], tenants: shops(2) }, { isOwner: true });
  for (const query of ['o‘tkazma', 'otkazmalar', 'filial', 'filiallarga', 'o‘tkazish', 'transfer', 'ko‘chirish', 'jo‘natish', 'Филиал']) {
    assert.ok(scorePlace(query, { title: row.label, keywords: row.keywords }) > 0, query);
  }
});

test('the page names itself', () => {
  assert.equal(pageInfo('/inventory/transfers').title, 'Filialga o‘tkazish');
  assert.equal(documentTitle('/inventory/transfers'), 'Filialga o‘tkazish — ILBI');
});

// 2026-12-17: only the goods travel. The sender picks goods and quantities; the receiving shop
// adds goods it already has to them and puts new ones in a category it picks or names.

test('quantities are typed with a comma or a dot, never below zero', () => {
  assert.equal(parseQuantity('2,5'), 2.5);
  assert.equal(parseQuantity(' 3 '), 3);
  assert.ok(Number.isNaN(parseQuantity('-1')));
  assert.ok(Number.isNaN(parseQuantity('')));
  assert.equal(quantityProblem('1.5', { unit: 'dona', available: '4.000' }), 'Dona butun son bo‘ladi');
  assert.equal(quantityProblem('5', { unit: 'dona', available: '4.000' }), 'Omborda 4 dona bor');
  assert.equal(quantityProblem('1,25', { unit: 'kg', available: '4.000' }), '');
});

test('the send list adds goods once and sends no category', () => {
  const cola = { id: 7, product_name: 'Cola', name: '1,5 l', unit: 'dona', stock_quantity: '12.000', barcode: '4780001' };
  let rows = addToDraft([], cola);
  rows = addToDraft(rows, cola);
  assert.deepEqual(rows.map(row => [row.variant.id, row.quantity]), [[7, '2']]);
  const body = dispatchBody({ requestKey: 'k', destinationId: '9', rows, note: '  haydovchi Akmal ' });
  assert.deepEqual(body, { request_key: 'k', destination_tenant_id: 9, note: 'haydovchi Akmal',
    items: [{ source_variant_id: 7, quantity: '2' }] });
});

const plan = {
  id: 15, kind: 'internal', source_tenant_name: 'Markaz',
  categories: [
    { id: 1, name: 'Ichimliklar', currency: 'UZS', parent_name: '' },
    { id: 2, name: 'Gazli', currency: 'UZS', parent_name: 'Ichimliklar' },
    { id: 3, name: 'Telefonlar', currency: 'USD', parent_name: '' },
  ],
  items: [
    { item_id: 1, unit: 'dona', currency: 'UZS', quantity_sent: '5.000', source_category_name: 'Ichimliklar',
      match: { variant_id: 40, product_name: 'Cola', variant_name: 'Standart', category_name: 'Ichimliklar' }, suggested_category_id: null },
    { item_id: 2, unit: 'dona', currency: 'UZS', quantity_sent: '3.000', source_category_name: 'Gazli', match: null, suggested_category_id: 2 },
    { item_id: 3, unit: 'kg', currency: 'UZS', quantity_sent: '2.500', source_category_name: 'Yong‘oqlar', match: null, suggested_category_id: null },
  ],
};

test('the receive form opens with everything arrived and a place for each new item', () => {
  const rows = receiveRows(plan);
  assert.equal(rows[1].category, '', 'goods the shop has need no category');
  assert.equal(rows[2].category, '2', 'the same-named category comes first');
  assert.equal(rows[3].category, NEW_CATEGORY);
  assert.equal(rows[3].newName, 'Yong‘oqlar', 'a new category is offered under the sender’s name');
  assert.equal(rows[3].received, '2,5');
  assert.deepEqual(receiveProblems(plan, rows), {});
  assert.deepEqual(receiveBody(plan, rows).items, [
    { item_id: 1, received_quantity: '5', discrepancy_reason: '' },
    { item_id: 2, received_quantity: '3', discrepancy_reason: '', destination_category_id: 2 },
    { item_id: 3, received_quantity: '2.5', discrepancy_reason: '', new_category_name: 'Yong‘oqlar' },
  ]);
  assert.deepEqual(receiveSummary(plan, rows), { amount: '8 dona · 2,5 kg', newCards: 2, newCategories: 1 });
});

test('a shortfall needs its reason, a new category its name, and nothing arrived needs no place', () => {
  const rows = receiveRows(plan);
  rows[1] = { ...rows[1], received: '4' };
  rows[3] = { ...rows[3], newName: '  ' };
  assert.deepEqual(receiveProblems(plan, rows), { 1: 'Farq sababini yozing', 3: 'Yangi kategoriya nomini yozing' });
  rows[1] = { ...rows[1], reason: 'Bittasi singan' };
  rows[3] = { ...rows[3], received: '0', reason: 'Kelmadi' };
  assert.deepEqual(receiveProblems(plan, rows), {});
  const body = receiveBody(plan, rows).items;
  assert.deepEqual(body[0], { item_id: 1, received_quantity: '4', discrepancy_reason: 'Bittasi singan' });
  assert.deepEqual(body[2], { item_id: 3, received_quantity: '0', discrepancy_reason: 'Kelmadi' });
  rows[2] = { ...rows[2], received: '7' };
  assert.equal(receiveProblems(plan, rows)[2], 'Yuborilganidan (3) ko‘p bo‘lmaydi');
});

test('categories are offered in the goods’ currency, a subcategory under its parent', () => {
  assert.deepEqual(categoryChoices(plan.categories, 'UZS'), [
    { value: '1', label: 'Ichimliklar' }, { value: '2', label: 'Ichimliklar › Gazli' },
  ]);
});

test('each shop sees only what it may do with a transfer', () => {
  const base = { id: 3, kind: 'internal', source_tenant: 7, destination_tenant: 8,
    items: [{ id: 1, quantity_sent: '5', quantity_received: '5', quantity_returned: '0', quantity_return_in_transit: '0', unit: 'dona' }] };
  assert.deepEqual(transferActions({ ...base, status: 'pending' }, { tenantId: 8 }),
    { incoming: true, receive: true, giveBack: false, closeDiscrepancy: false });
  assert.equal(transferActions({ ...base, status: 'pending' }, { tenantId: 7, isOwner: true }).receive, false, 'the sender cannot receive');
  assert.equal(transferActions({ ...base, status: 'delivered' }, { tenantId: 8 }).giveBack, true, 'goods go back from the shop that got them');
  assert.equal(transferActions({ ...base, status: 'delivered' }, { tenantId: 7, isOwner: true }).giveBack, false);
  assert.equal(transferActions({ ...base, status: 'discrepancy' }, { tenantId: 7, isOwner: true }).closeDiscrepancy, true);
  assert.equal(transferActions({ ...base, status: 'discrepancy' }, { tenantId: 7, isOwner: false }).closeDiscrepancy, false);
  assert.equal(transferAmount(base), '1 xil tovar · 5 dona');
});
