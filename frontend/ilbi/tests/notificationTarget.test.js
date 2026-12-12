import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { APP_ROUTES, isAppPath, notificationTarget } from '../src/utils/notificationTarget.js';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const signedIn = app.slice(app.indexOf('<Layout />'));
const target = n => notificationTarget(n);

test('the list of pages is the one App.jsx serves after sign-in', () => {
  const routes = [...signedIn.matchAll(/path="([^"*]+)"/g)].map(match => `/${match[1].replace(/^\//, '')}`);
  for (const route of routes) assert.ok(APP_ROUTES.includes(route), `${route} is known`);
  for (const route of APP_ROUTES.filter(route => route !== '/support')) assert.ok(routes.includes(route), `${route} is served`);
});

test('the debt warning opens that customer on the debts page, old and new addresses alike', () => {
  assert.deepEqual(target({ type: 'debt_threshold_warning', link: '/sales/counterparties/11/' }), { url: '/debts?workspace_id=11' });
  assert.deepEqual(target({ type: 'debt_threshold_warning', link: '/debts?workspace_id=11' }), { url: '/debts?workspace_id=11' });
  assert.deepEqual(target({ type: 'debt_due_reminder', link: '/debts?workspace_id=7' }), { url: '/debts?workspace_id=7' });
  assert.deepEqual(target({ type: 'debt_threshold_warning', link: '' }), { url: '/debts' });
});

test('a Z-report opens that report, also from an old notification without an address', () => {
  assert.deepEqual(target({ type: 'daily_z_report', title: 'Kunlik Z-Hisobot (#42)', link: '' }), { url: '/shifts?workspace_action=z_report&workspace_id=42' });
  assert.deepEqual(target({ type: 'daily_z_report', title: 'Z', link: '/shifts?workspace_action=z_report&workspace_id=43' }), { url: '/shifts?workspace_action=z_report&workspace_id=43' });
  assert.deepEqual(target({ type: 'daily_z_report', title: 'Kunlik Z-Hisobot', link: '' }), { url: '/shifts', state: { searchTab: 'reports' } });
});

test('B2B notices open the right tab of the B2B page', () => {
  assert.deepEqual(target({ type: 'b2b_transfer_request', link: '/b2b' }), { url: '/b2b', state: { searchTab: 'inbox' } });
  assert.deepEqual(target({ type: 'b2b_transfer_rejected', link: '/sales/b2b/inbox/' }), { url: '/b2b', state: { searchTab: 'inbox' } });
  assert.deepEqual(target({ type: 'b2b_transfer_accepted', link: '/sales/45/' }), { url: '/b2b', state: { searchTab: 'outgoing' } });
  assert.deepEqual(target({ type: 'b2b_transfer_rejected', title: 'B2B qabul muddati tugadi', link: '/sales/45/' }), { url: '/b2b', state: { searchTab: 'inbox' } });
});

test('other kinds: receipt, low stock, support, reminders', () => {
  assert.deepEqual(target({ type: 'x', link: '/sales/45/' }), { url: '/sales?workspace_id=45' });
  assert.deepEqual(target({ type: 'low_stock_alert', link: '/inventory' }), { url: '/inventory?workspace_action=low_stock' });
  assert.deepEqual(target({ type: 'support_message', link: '/support?conversation=abc' }), { url: '/support?conversation=abc' });
  assert.deepEqual(target({ type: 'workspace_due', link: '/workspace/reminders/3/' }), { event: 'workspace_open_reminders' });
});

test('never the landing page or another site', () => {
  for (const link of ['https://example.com/x', '//example.com', '/no-such-page', 'javascript:alert(1)']) {
    assert.equal(isAppPath(link), false, link);
    assert.equal(target({ type: 'unknown', link }), null, link);
  }
  assert.equal(target({ type: 'unknown', link: '' }), null);
  assert.equal(target(null), null);
});
