import assert from 'node:assert/strict';
import test from 'node:test';

import { documentTitle, pageInfo, searchInfo, SITE_TITLE } from '../src/components/layout/pageInfo.js';

test('every signed-in page names itself in the browser tab', () => {
  const paths = ['/dashboard', '/pos', '/catalog', '/catalog/prices', '/sales/promotions', '/inventory', '/inventory/transfers', '/inventory/analysis', '/sales', '/debts', '/b2b', '/shifts', '/reports', '/my-tenants', '/tenants',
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

test('public pages name what people search for; receipts and unknown paths get plain ones', () => {
  assert.equal(documentTitle('/'), 'ILBI — do‘kon uchun kassa va ombor dasturi');
  assert.equal(documentTitle('/download'), 'ILBI yuklab olish — Windows, Linux va Android');
  assert.equal(documentTitle('/login'), 'Kirish — ILBI');
  assert.equal(documentTitle('/r/abc123'), 'Elektron chek — ILBI');
  assert.equal(documentTitle('/no-such-page'), SITE_TITLE);
});

test('only the pages in the sitemap get a canonical address and a description of their own', () => {
  assert.deepEqual(searchInfo('/').canonical, 'https://ilbi.uz/');
  assert.deepEqual(searchInfo('/download').canonical, 'https://ilbi.uz/download');
  assert.notEqual(searchInfo('/').description, searchInfo('/download').description);
  for (const info of [searchInfo('/'), searchInfo('/download')]) {
    assert.equal(info.indexed, true);
    assert.ok(info.description.length >= 70 && info.description.length <= 160, info.description);
  }
  for (const path of ['/login', '/dashboard', '/download/extra', '/desktop-guide', '/r/abc123']) assert.deepEqual(searchInfo(path), { indexed: false }, path);
});
