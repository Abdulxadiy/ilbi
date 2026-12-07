import assert from 'node:assert/strict';
import test from 'node:test';

import { documentTitle, pageInfo, SITE_TITLE } from '../src/components/layout/pageInfo.js';

test('every signed-in page names itself in the browser tab', () => {
  const paths = ['/dashboard', '/pos', '/catalog', '/catalog/prices', '/sales/promotions', '/inventory', '/inventory/analysis', '/sales', '/debts', '/b2b', '/shifts', '/reports', '/my-tenants', '/tenants',
    '/employees', '/services', '/accounts', '/audit', '/history', '/profile', '/docs', '/support', '/seller-profiles/review'];
  const titles = paths.map(path => documentTitle(path));
  for (const [index, title] of titles.entries()) {
    assert.match(title, / — ILBI$/, paths[index]);
    assert.notEqual(title, SITE_TITLE, paths[index]);
  }
  assert.equal(new Set(titles).size, titles.length, 'no two pages share a tab title');
  assert.equal(documentTitle('/pos'), 'Kassa (POS) — ILBI');
  assert.equal(documentTitle('/inventory'), 'Ombor — ILBI');
});

test('the tab and the page heading use the same name, also for the administrator', () => {
  assert.equal(documentTitle('/dashboard', false), `${pageInfo('/dashboard', false).title} — ILBI`);
  assert.equal(documentTitle('/dashboard', true), 'Boshqaruv paneli — ILBI');
  assert.equal(documentTitle('/support', true), 'Yordam: murojaatlar — ILBI');
});

test('public pages keep their known titles; receipts and unknown paths get plain ones', () => {
  assert.equal(documentTitle('/'), 'ILBI — Har bir savdo. Bir butun manzara.');
  assert.equal(documentTitle('/download'), 'ILBI — Yuklab olish');
  assert.equal(documentTitle('/login'), 'Kirish — ILBI');
  assert.equal(documentTitle('/r/abc123'), 'Elektron chek — ILBI');
  assert.equal(documentTitle('/no-such-page'), SITE_TITLE);
});
