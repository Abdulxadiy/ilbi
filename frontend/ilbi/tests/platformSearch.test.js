import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { getNavigation } from '../src/components/layout/navigation.js';
import { SEARCH_PLACES } from '../src/components/layout/searchIndex.js';
import { canSeePlace, normalizeSearchText, placeTarget, placeTrail, scorePlace, searchPlaces } from '../src/utils/platformSearch.js';

const SRC = new URL('../src/', import.meta.url).pathname;
const sources = (dir = SRC) => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? sources(path) : /\.(jsx?|tsx?)$/.test(name) ? [path] : [];
});
const allSource = sources().map(path => readFileSync(path, 'utf8')).join('\n');

function contextFor({ user, isAdmin = false, isOwner = false, isDeputy = false, perms = [], desktop = false }) {
  const navItems = getNavigation({ user, isOwner, isAdmin, isDeputy });
  return {
    isAdmin, actsAsOwner: isOwner, isDeputy, desktop,
    routes: new Set(navItems.map(item => item.to)),
    can: code => perms.includes('*') || perms.includes(code),
  };
}
const admin = contextFor({ user: { id: 1, role: 'platform_admin', permissions: [] }, isAdmin: true });
const owner = contextFor({ user: { id: 2, role: 'owner', permissions: ['*'] }, isOwner: true, perms: ['*'] });
const cashier = contextFor({ user: { id: 3, role: 'staff', permissions: ['sales.add_sale'] }, perms: ['sales.add_sale'] });
const ids = (query, context, limit = 20) => searchPlaces(SEARCH_PLACES, query, context, limit).map(place => place.id);

test('one spelling for Latin, Cyrillic, o‘/o, x/h and q/k', () => {
  assert.equal(normalizeSearchText('Zaxira'), normalizeSearchText('zahira'));
  assert.equal(normalizeSearchText('ЗАХИРА'), normalizeSearchText('zaxira'));
  assert.equal(normalizeSearchText('O‘chirilgan do‘konlar'), normalizeSearchText('ochirilgan dokonlar'));
  assert.equal(normalizeSearchText('Do‘kon'), 'dokon');
  assert.equal(normalizeSearchText("o'chirilgan"), normalizeSearchText('o`chirilgan'));
  assert.equal(normalizeSearchText('Ҳисобот'), normalizeSearchText('hisobot'));
  assert.equal(normalizeSearchText('qarz'), normalizeSearchText('karz'));
  assert.equal(normalizeSearchText('  Z-hisobot!  '), 'z xisobot');
});

test('the administrator typing "zaxira" is taken to the backup status', () => {
  const found = ids('zaxira', admin);
  assert.equal(found[0], 'admin-backup-status');
  assert.ok(found.includes('admin-centre-backup'));
  const target = placeTarget(SEARCH_PLACES.find(place => place.id === 'admin-backup-status'));
  assert.deepEqual(target, { url: '/services', state: { searchTab: 'platform', searchAnchor: 'platform-backup' } });
  assert.equal(placeTrail(SEARCH_PLACES.find(place => place.id === 'admin-backup-status')), 'Xizmatlar va sozlamalar › Platforma bildirishnomalari');
  // Endings and other spellings find it too.
  assert.equal(ids('zaxiralar', admin)[0], 'admin-backup-status');
  assert.equal(ids('захира', admin)[0], 'admin-backup-status');
  assert.ok(ids('backup', admin).includes('admin-backup-status'));
});

test('each role finds only what it may open', () => {
  assert.ok(!ids('zaxira', owner).some(id => id.startsWith('admin-')), 'a shop never sees the platform cards');
  assert.ok(!ids('telegram', cashier).some(id => id.startsWith('services-')), 'a cashier without the settings permission');
  const clerk = contextFor({ user: { id: 4, role: 'staff', permissions: ['tenants.manage_settings'] }, perms: ['tenants.manage_settings'] });
  assert.ok(ids('telegram', clerk).includes('services-telegram'));
  assert.ok(ids('chegirma', owner).includes('services-discount-limit'));
  assert.ok(!ids('chegirma', admin).includes('services-discount-limit'), 'the shop-only cards stay away from the admin');
  assert.ok(ids('telegram', admin).includes('services-telegram'), 'the admin edits a chosen shop’s Telegram');
  assert.ok(!ids('kirim', cashier).includes('stock-intake'), 'no intake without its permission');
  assert.ok(ids('kirim', owner).includes('stock-intake'));
  const deputy = contextFor({ user: { id: 5, role: 'staff', permissions: ['*'] }, isOwner: true, isDeputy: true, perms: ['*'] });
  assert.ok(ids('orinbosar', owner).includes('employees-deputy'));
  assert.ok(!ids('orinbosar', deputy).includes('employees-deputy'), 'only the owner appoints a deputy');
  const desktop = { ...owner, desktop: true };
  assert.ok(ids('sessiya', owner).includes('profile-sessions'));
  assert.ok(!ids('sessiya', desktop).includes('profile-sessions'), 'the Windows app has no sign-in list');
});

test('better answers come first and an unrelated word finds nothing', () => {
  assert.equal(ids('smena yopish', owner)[0], 'shift-close');
  assert.equal(ids('parol', owner)[0], 'profile-password');
  assert.equal(ids('abc', owner)[0], 'analysis-abc');
  assert.deepEqual(ids('qwertyzz', owner), []);
  assert.deepEqual(ids('   ', owner), []);
  assert.ok(scorePlace('valyuta', { title: 'Valyuta kursi (1 USD)', keywords: '' }) > scorePlace('valyuta', { title: 'Kurs', keywords: 'valyuta' }));
});

test('every place is complete, unique and leads somewhere real', () => {
  const app = readFileSync(join(SRC, 'App.jsx'), 'utf8');
  const routes = [...app.matchAll(/path="([^"]+)"/g)].map(match => `/${match[1].replace(/^\//, '')}`);
  const routeOf = path => routes.find(route => new RegExp(`^${route.replace(/:[^/]+/g, '[^/]+')}$`).test(path));
  const seen = new Set();
  for (const place of SEARCH_PLACES) {
    assert.ok(place.id && !seen.has(place.id), `unique id ${place.id}`);
    seen.add(place.id);
    assert.ok(place.title && Array.isArray(place.where) && place.where.length, place.id);
    assert.ok(['page', 'tab', 'card', 'setting', 'action'].includes(place.kind), place.id);
    assert.ok(routeOf(place.to), `${place.id}: ${place.to} is a route`);
    if (place.anchor) assert.ok(allSource.includes(`data-search-anchor="${place.anchor}"`), `${place.id}: anchor ${place.anchor} is on a card`);
  }
});

test('a tab named in router state is one the page reads', () => {
  const pages = {
    '/services': 'pages/Services.jsx', '/catalog': 'pages/Catalog.jsx', '/b2b': 'pages/B2BTransactions.jsx',
    '/shifts': 'pages/Shifts.jsx', '/inventory': 'pages/Inventory.jsx', '/docs': 'pages/Documentation.jsx', '/support': 'pages/Support.jsx',
  };
  for (const place of SEARCH_PLACES.filter(row => row.tab)) {
    const file = pages[place.to];
    assert.ok(file, `${place.id}: ${place.to} reads tabs from search`);
    const text = readFileSync(join(SRC, file), 'utf8');
    assert.ok(text.includes('useSearchTab('), `${file} uses useSearchTab`);
    if (place.to === '/docs') assert.ok(place.tab === 'guide' || text.includes(`key: '${place.tab}'`), place.id);
    else if (place.tab !== 'platform') assert.ok(text.includes(`'${place.tab}'`), `${place.id}: ${file} knows tab ${place.tab}`);
  }
  for (const place of SEARCH_PLACES.filter(row => row.params?.bolim || row.params?.tahlil || row.params?.hisobot)) {
    assert.ok(Object.values(place.params).every(value => allSource.includes(`'${value}'`)), `${place.id}: the page reads ${JSON.stringify(place.params)}`);
  }
});

test('canSeePlace keeps the menu as the gate', () => {
  const place = { id: 'x', title: 'X', where: ['Y'], to: '/reports', kind: 'tab' };
  assert.equal(canSeePlace(place, owner), true);
  assert.equal(canSeePlace(place, cashier), false, 'the cashier has no reports page');
  assert.equal(canSeePlace({ ...place, role: 'admin' }, owner), false);
  assert.equal(canSeePlace({ ...place, to: '/dashboard', role: 'shop' }, admin), false);
});
