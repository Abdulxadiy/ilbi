import assert from 'node:assert/strict';
import test from 'node:test';

import { getNavigation } from '../src/components/layout/navigation.js';
import { deputyOf } from '../src/utils/deputy.js';
import { ownerRightsIn } from '../src/utils/debtAdjustmentCommands.js';

const routes = items => items.map(item => item.to);
const deputyUser = { id: 7, role: 'staff', permissions: ['*', 'sales.add_sale'] };
const cashier = { id: 8, role: 'staff', permissions: ['sales.add_sale'] };

test('the deputy sees the owner menu of the shop, but not the owner own list of shops', () => {
  const items = routes(getNavigation({ user: deputyUser, isOwner: true, isAdmin: false, isDeputy: true }));
  for (const route of ['/history', '/employees', '/audit', '/services', '/reports', '/sales/bonus', '/sales/promotions']) {
    assert.ok(items.includes(route), route);
  }
  assert.ok(!items.includes('/my-tenants'));
  const owner = routes(getNavigation({ user: { id: 1, role: 'owner', permissions: ['*'] }, isOwner: true, isAdmin: false }));
  assert.ok(owner.includes('/my-tenants'));
});

test('an ordinary staff member keeps the staff menu', () => {
  const items = routes(getNavigation({ user: cashier, isOwner: false, isAdmin: false }));
  for (const route of ['/history', '/employees', '/audit', '/my-tenants']) assert.ok(!items.includes(route), route);
});

test('deputyOf reads the shop row the server sends', () => {
  assert.deepEqual(deputyOf({ id: 3, is_deputy: true, deputy_owner_name: 'Ali Valiyev', deputy_since: '2026-12-08T10:00:00Z' }),
    { ownerName: 'Ali Valiyev', since: '2026-12-08T10:00:00Z' });
  assert.equal(deputyOf({ id: 3, is_deputy: false }), null);
  assert.equal(deputyOf(null), null);
});

test('owner rights for refunds: the owner in an own shop, or the deputy where the server says so', () => {
  assert.equal(ownerRightsIn({ role: 'owner' }, { is_owner: true }), true);
  assert.equal(ownerRightsIn({ role: 'staff' }, { is_deputy: true }), true);
  assert.equal(ownerRightsIn({ role: 'staff' }, { is_owner: false }), false);
  // An owner account that is only staff in someone else's shop, and a staff flag the server never sent.
  assert.equal(ownerRightsIn({ role: 'owner' }, { is_owner: false, is_deputy: true }), false);
  assert.equal(ownerRightsIn({ role: 'staff' }, { is_owner: true }), false);
  assert.equal(ownerRightsIn({ role: 'platform_admin' }, { is_deputy: true }), false);
});
