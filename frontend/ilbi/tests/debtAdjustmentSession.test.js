import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import { invalidateAuthenticationRequests, setTokens } from '../src/api/client.js';
import { captureAdjustmentSession } from '../src/utils/debtAdjustmentCommands.js';

class Storage {
  data = new Map();
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
const token = userId => `test.${Buffer.from(JSON.stringify({ user_id: userId, exp: Date.now() / 1000 + 3600 })).toString('base64url')}.test`;
// Another tab writing a token into shared storage: this tab's session generation stays the same.
const tokenFromAnotherTab = value => setTokens(value, value, null, true);
const owner = { id: 9449, role: 'owner', terms_accepted: true, tenants: [{ id: 3673, is_owner: true }, { id: 3674, is_owner: true }] };
const shop = owner.tenants[0];
const changed = { message: 'Sessiya yoki do‘kon o‘zgardi. Asl qaytarish yozuvi saqlandi.' };

beforeEach(() => {
  globalThis.localStorage = new Storage();
  globalThis.sessionStorage = new Storage();
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://ilbi.uz' } });
  globalThis.CustomEvent = class extends Event { constructor(name, options) { super(name); this.detail = options?.detail; } };
  localStorage.setItem('ilbi_active_tenant:9449', '3673');
});

test('the owner of the shop passes with the token the server really writes', () => {
  // SimpleJWT 5.5 writes the account as text ("9449"); older and desktop tokens carry a number.
  for (const userId of ['9449', 9449]) {
    setTokens(token(userId), token(userId));
    const session = captureAdjustmentSession(owner, shop);
    assert.deepEqual(session.source, { origin: 'https://ilbi.uz', actorId: 9449, tenantId: 3673 });
    assert.doesNotThrow(() => session.assertCurrent());
  }
});

test('another account, a lost token, another shop or a new sign-in still stops a refund', () => {
  setTokens(token('9449'), token('9449'));
  const session = captureAdjustmentSession(owner, shop);
  for (const other of [token('9450'), token(9450), token('94490'), token(null), token(''), 'not-a-token']) {
    tokenFromAnotherTab(other);
    assert.throws(() => session.assertCurrent(), changed, other);
  }
  tokenFromAnotherTab(token('9449'));
  assert.doesNotThrow(() => session.assertCurrent());

  sessionStorage.setItem('ilbi_active_tenant:9449', '3674');
  assert.throws(() => session.assertCurrent(), changed);
  sessionStorage.removeItem('ilbi_active_tenant:9449');
  assert.doesNotThrow(() => session.assertCurrent());

  window.location.origin = 'https://other.example';
  assert.throws(() => session.assertCurrent(), changed);
  window.location.origin = 'https://ilbi.uz';
  assert.doesNotThrow(() => session.assertCurrent());

  invalidateAuthenticationRequests();
  assert.throws(() => session.assertCurrent(), changed);
});

test('only an owner of the selected shop may start', () => {
  setTokens(token('9449'), token('9449'));
  assert.throws(() => captureAdjustmentSession({ ...owner, role: 'staff' }, shop), /egasi vakolati/);
  assert.throws(() => captureAdjustmentSession({ ...owner, tenants: [{ id: 3673, is_owner: false }] }, shop), /egasi vakolati/);
  assert.throws(() => captureAdjustmentSession(owner, { id: 1 }), /egasi vakolati/);
  tokenFromAnotherTab(token('9450'));
  assert.throws(() => captureAdjustmentSession(owner, shop), changed);
});
