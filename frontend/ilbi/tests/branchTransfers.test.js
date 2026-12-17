import assert from 'node:assert/strict';
import test from 'node:test';

import { getNavigation } from '../src/components/layout/navigation.js';
import { documentTitle, pageInfo } from '../src/components/layout/pageInfo.js';
import { scorePlace } from '../src/utils/platformSearch.js';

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
