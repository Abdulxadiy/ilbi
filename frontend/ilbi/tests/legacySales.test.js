import assert from 'node:assert/strict';
import test from 'node:test';

import { getNavigation } from '../src/components/layout/navigation.js';
import { documentTitle, pageInfo } from '../src/components/layout/pageInfo.js';

const routes = (user, isOwner = false) => getNavigation({ user, isOwner, isAdmin: false }).map(item => item.to);

test('the old receipts follow the sales history permission in the menu', () => {
  assert.ok(routes({ id: 1, role: 'owner', permissions: ['*'] }, true).includes('/sales/archive'));
  assert.ok(routes({ id: 2, role: 'staff', permissions: ['sales.view_sale'] }).includes('/sales/archive'));
  assert.ok(!routes({ id: 3, role: 'staff', permissions: ['sales.add_sale'] }).includes('/sales/archive'),
    'a cashier who cannot see the sales history does not see the archive either');
  assert.ok(!routes({ id: 4, role: 'platform_admin', permissions: [] }).includes('/sales/archive'));
});

test('the archive page names itself', () => {
  assert.equal(pageInfo('/sales/archive').title, 'Eski savdolar');
  assert.equal(documentTitle('/sales/archive'), 'Eski savdolar — ILBI');
});
