import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { refreshAccessToken, request, getAccessToken, getRefreshToken, setTokens, clearTokens, endServerSession, retireStoredTokens, webSessionFacts, inventoryApi, catalogApi } from '../src/api/client.js';
import { publicSupportRequest } from '../src/api/support.js';
import { getOrCreateRequestKey } from '../src/utils/requestKey.js';

class Storage {
  data = new Map();
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
const token = (user = 1, expires = Date.now() / 1000 + 3600) => `test.${Buffer.from(JSON.stringify({ user_id: user, exp: expires })).toString('base64url')}.test`;
// What the server says about a browser sign-in.
const session = { client: 'web', idle_seconds: 1800, expires_at: Math.floor(Date.now() / 1000) + 86400 };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  globalThis.localStorage = new Storage();
  globalThis.sessionStorage = new Storage();
  globalThis.window = new EventTarget();
  globalThis.CustomEvent = class extends Event { constructor(name, options) { super(name); this.detail = options?.detail; } };
  globalThis.crypto ??= webcrypto;
});

test('desktop online writes and refresh stay in the cloud; enrolled offline tokens stay local', async () => {
  window.ilbiDesktop = { version: 'qa' };
  for (const offline of [false, true]) {
    const value = `test.${Buffer.from(JSON.stringify({ user_id: 1, exp: Date.now()/1000+3600, ...(offline ? {desktop_device:'qa'} : {}) })).toString('base64url')}.test`;
    setTokens(value, value);
    let writes = 0, refreshes = 0;
    globalThis.fetch = async (url, options) => {
      assert.equal(options.headers['X-ILBI-Cloud-Session'], offline ? undefined : 'true');
      if (url.endsWith('/auth/token/refresh/')) { refreshes++; return json({access:value}); }
      assert.equal(options.method, 'POST'); writes++; return json({id:71});
    };
    await request('/catalog/categories/', {method:'POST',body:{name:'Synthetic'}});
    await refreshAccessToken();
    assert.equal(writes, 1); assert.equal(refreshes, 1);
  }
});

test('a browser keeps no token in storage: the access token is in memory, the refresh token in its cookie', async () => {
  const access = token();
  setTokens(access, 'never-kept', true, false, session);
  assert.equal(getAccessToken(), access);
  assert.match(getRefreshToken(), /^web:[0-9a-f]{24}$/);
  for (const store of [localStorage, sessionStorage]) {
    for (const [key, value] of store.data) assert.ok(!value.includes(access) && !value.includes('never-kept'), `${key} holds a token`);
  }
  assert.deepEqual(Object.keys(JSON.parse(localStorage.getItem('ilbi_session_mark'))).sort(), ['exp', 'id', 'idle']);
  assert.deepEqual(webSessionFacts(), { idleSeconds: 1800, expiresAt: session.expires_at });

  // Another tab signed out (the mark is gone): this tab's token is not used any more.
  localStorage.removeItem('ilbi_session_mark');
  assert.equal(getAccessToken(), null);
  assert.equal(getRefreshToken(), null);
});

test('a browser signs out through its cookie: nothing secret in the body, and it never fails locally', async () => {
  setTokens(token(), null, null, false, session);
  const name = getRefreshToken();
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push([url, options]); return new Response(null, { status: 204 }); };
  assert.equal(await endServerSession(), true);
  const [url, options] = calls[0];
  assert.equal(url, '/api/v1/auth/logout/');
  assert.equal(options.method, 'POST');
  assert.equal(options.keepalive, true);
  assert.deepEqual(JSON.parse(options.body), {});
  assert.equal(options.headers['X-ILBI-Session'], 'web');
  assert.equal(options.headers.Authorization, undefined);
  assert.equal(options.headers['X-ILBI-Cloud-Session'], undefined);
  assert.equal(getRefreshToken(), name, 'the caller decides when the local mark goes');

  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal(await endServerSession(), false);
  globalThis.fetch = async () => json({ detail: 'unavailable' }, 503);
  assert.equal(await endServerSession(), false);

  clearTokens();
  globalThis.fetch = async () => { throw new Error('nothing may be sent'); };
  assert.equal(await endServerSession(), false);
  // The login page ends whatever sign-in the cookie still names, mark or no mark.
  let sent = 0;
  globalThis.fetch = async () => { sent += 1; return new Response(null, { status: 204 }); };
  assert.equal(await endServerSession(null, { always: true }), true);
  assert.equal(sent, 1);
});

test('tokens left in storage by an earlier build are ended on the server and removed', async () => {
  const refresh = token(7);
  const profile = { id: 7, tenants: [{ id: 3 }] };
  localStorage.setItem('ilbi_access_token', token(7));
  localStorage.setItem('ilbi_refresh_token', refresh);
  localStorage.setItem('ilbi_user', JSON.stringify(profile));
  sessionStorage.setItem('ilbi_refresh_token', token(7, 1));
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push([url, options]); return new Response(null, { status: 204 }); };
  assert.deepEqual(retireStoredTokens(), { userId: 7, profile });
  assert.equal(calls.length, 1, 'an expired token needs no call');
  assert.equal(calls[0][0], '/api/v1/auth/logout/');
  assert.deepEqual(JSON.parse(calls[0][1].body), { refresh });
  for (const store of [localStorage, sessionStorage]) {
    for (const key of ['ilbi_access_token', 'ilbi_refresh_token', 'ilbi_user', 'inventra_access_token', 'inventra_refresh_token']) assert.equal(store.getItem(key), null);
  }
  assert.equal(getAccessToken(), null);
  assert.equal(retireStoredTokens(), null);

  // The desktop app keeps its own tokens.
  window.ilbiDesktop = { version: 'qa' };
  localStorage.setItem('ilbi_refresh_token', refresh);
  assert.equal(retireStoredTokens(), null);
  assert.equal(localStorage.getItem('ilbi_refresh_token'), refresh);
});

test('desktop: signing out sends only the refresh token, in the body', async () => {
  window.ilbiDesktop = { version: 'qa' };
  const refresh = token();
  setTokens(token(), refresh);
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push([url, options]); return new Response(null, { status: 204 }); };
  assert.equal(await endServerSession(), true);
  assert.deepEqual(JSON.parse(calls[0][1].body), { refresh });
  assert.equal(calls[0][1].headers['X-ILBI-Session'], undefined);
  assert.equal(getRefreshToken(), refresh, 'the caller decides when the local copy goes');
  globalThis.fetch = async () => { throw new Error('nothing may be sent'); };
  assert.equal(await endServerSession(token(1, Date.now() / 1000 - 60)), false);
  assert.equal(await endServerSession('not-a-token'), false);
  clearTokens();
  assert.equal(await endServerSession(), false);
});

test('desktop: an online sign-in is ended in the cloud, an offline session only by the app itself', async () => {
  window.ilbiDesktop = { version: 'qa' };
  const cloud = token();
  const offline = `test.${Buffer.from(JSON.stringify({ user_id: 1, exp: Date.now() / 1000 + 3600, desktop_device: 'qa' })).toString('base64url')}.test`;
  const headers = [];
  globalThis.fetch = async (url, options) => { headers.push(options.headers); return new Response(null, { status: 204 }); };
  assert.equal(await endServerSession(cloud), true);
  assert.equal(await endServerSession(offline), false);
  assert.equal(headers.length, 1);
  assert.equal(headers[0]['X-ILBI-Cloud-Session'], 'true');
});

test('Excel requests return binary data and keep structured server errors', async () => {
  setTokens(token(), token());
  globalThis.fetch = async () => new Response(new Uint8Array([80, 75, 3, 4]), {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  });
  const blob = await request('/inventory/stock/export/', { responseType: 'blob' });
  assert.ok(blob instanceof Blob);
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [80, 75, 3, 4]);
  globalThis.fetch = async () => json({ detail: 'Export denied' }, 403);
  await assert.rejects(request('/inventory/stock/export/', { responseType: 'blob' }), /Export denied/);
});

test('inventory filtering and export can load the entire stock list', async () => {
  setTokens(token(), token());
  const rows = Array.from({ length: 28 }, (_, index) => ({ id: index + 1 }));
  globalThis.fetch = async url => {
    assert.equal(url, '/api/v1/inventory/stock/');
    return json(rows);
  };
  assert.equal((await inventoryApi.getStock({})).length, 28);
});

test('expired access refreshes through the cookie and keeps the sign-in', async () => {
  setTokens(token(1, 1), null, null, false, session);
  const name = getRefreshToken();
  const access = token(1, Date.now() / 1000 + 7200);
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push(options); return json({ access, session: { ...session, idle_seconds: 900 } }); };
  assert.equal(await refreshAccessToken(), access);
  assert.equal(getAccessToken(), access);
  assert.equal(getRefreshToken(), name);
  assert.equal(calls[0].headers['X-ILBI-Session'], 'web');
  assert.deepEqual(JSON.parse(calls[0].body), {}, 'the page has no refresh token to send');
  assert.equal(webSessionFacts().idleSeconds, 900, 'the server may change the idle limit');
});

test('desktop: expired access refreshes without losing the valid refresh token', async () => {
  window.ilbiDesktop = { version: 'qa' };
  const refresh = token();
  setTokens(token(1, 1), refresh);
  const access = token(1, Date.now() / 1000 + 7200);
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push(options); return json({ access }); };
  assert.equal(await refreshAccessToken(), access);
  assert.equal(getAccessToken(), access);
  assert.equal(getRefreshToken(), refresh);
  assert.deepEqual(JSON.parse(calls[0].body), { refresh });
  assert.equal(calls[0].headers['X-ILBI-Session'], undefined);
});

test('parallel callers share one refresh request', async () => {
  setTokens(token(1, 1), token());
  let count = 0;
  let complete;
  globalThis.fetch = () => { count += 1; return new Promise((resolve) => { complete = resolve; }); };
  const first = refreshAccessToken();
  const second = refreshAccessToken();
  assert.equal(count, 1);
  const access = token();
  complete(json({ access }));
  assert.deepEqual(await Promise.all([first, second]), [access, access]);
});

test('network failure preserves the sign-in for a later retry', async () => {
  setTokens(token(1, 1), null, null, false, session);
  const name = getRefreshToken();
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  await assert.rejects(refreshAccessToken(), /offline/);
  assert.equal(getRefreshToken(), name);
});

test('a rejected refresh logs out once', async () => {
  setTokens(token(1, 1), token());
  let count = 0;
  window.addEventListener('auth:logout', () => { count += 1; });
  globalThis.fetch = async () => json({ detail: 'revoked' }, 401);
  await assert.rejects(refreshAccessToken(), /revoked/);
  assert.equal(getRefreshToken(), null);
  assert.equal(count, 1);
});

test('an old refresh rejection cannot log out a newly logged in account', async () => {
  setTokens(token(1, 1), token(1));
  let complete;
  globalThis.fetch = () => new Promise((resolve) => { complete = resolve; });
  const pending = refreshAccessToken();
  const next = token(2);
  setTokens(next, next, null, false, session);
  const name = getRefreshToken();
  complete(json({ detail: 'revoked' }, 401));
  await assert.rejects(pending);
  assert.equal(getRefreshToken(), name);
  assert.equal(getAccessToken(), next);
});

test('a sign-in the server ended for idling says so when it logs out', async () => {
  setTokens(token(1, 1), null, null, false, session);
  const reasons = [];
  window.addEventListener('auth:logout', event => reasons.push(event.detail?.reason));
  globalThis.fetch = async () => json({ detail: 'Sessiya yopildi', code: 'session_idle' }, 401);
  await assert.rejects(refreshAccessToken(), /Sessiya yopildi/);
  assert.deepEqual(reasons, ['idle']);
  assert.equal(getRefreshToken(), null);
});

test('a new tab asks for an access token before its first request', async () => {
  setTokens(token(), null, null, false, session);
  const mark = localStorage.getItem('ilbi_session_mark');
  // What a second tab starts with: the shared mark, and nothing in memory.
  clearTokens();
  localStorage.setItem('ilbi_session_mark', mark);
  localStorage.setItem('ilbi_active_tenant:1', '12');
  const access = token();
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url, options.headers]);
    return url.endsWith('/auth/token/refresh/') ? json({ access, session }) : json([]);
  };
  await request('/catalog/categories/');
  assert.deepEqual(calls.map(([url]) => url), ['/api/v1/auth/token/refresh/', '/api/v1/catalog/categories/']);
  assert.equal(calls[1][1].Authorization, `Bearer ${access}`);
  assert.equal(calls[1][1]['X-Tenant-ID'], '12');
  assert.equal(calls[1][1]['X-ILBI-Session'], undefined, 'only the sign-in endpoints get the browser header');
});

test('authenticated requests retry once, retaining the selected tenant', async () => {
  const expired = token(1, 1);
  const access = token();
  setTokens(expired, token());
  localStorage.setItem('ilbi_active_tenant:1', '12');
  let count = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/token/refresh/')) return json({ access });
    count += 1;
    assert.equal(options.headers['X-Tenant-ID'], '12');
    if (count === 1) return json({ detail: 'expired' }, 401);
    assert.equal(options.headers.Authorization, `Bearer ${access}`);
    return json([{ id: 7 }]);
  };
  assert.deepEqual(await request('/sales/'), [{ id: 7 }]);
  assert.equal(count, 2);
});

test('public login requests omit expired authorization', async () => {
  setTokens(token(1, 1), token());
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, undefined);
    return json({ login_ticket: 'ticket' });
  };
  assert.deepEqual(await request('/auth/admin-login/', { method: 'POST', body: {} }), { login_ticket: 'ticket' });
});

test('failed requests cannot retain echoed credentials in Error message, stack or nested data', async () => {
  const password = 'Synthetic entered password!42';
  globalThis.fetch = async (_url, options) => {
    assert.equal(JSON.parse(options.body).password, password);
    return json({ error: { code: 'validation_error', message: `Rejected ‹${password}›`, details: { password: [`Rejected ${password}`], amount: ['12345.67'] } }, token: 'private-response-token' }, 400);
  };
  await assert.rejects(request('/auth/admin-login/', { method: 'POST', body: { username: 'owner', password } }), error => {
    for (const text of [error.message, error.stack, JSON.stringify(error.data)]) {
      assert(!text.includes(password)); assert(!text.includes('private-response-token'));
    }
    assert.equal(error.data.error.details.amount[0], '12345.67');
    return true;
  });
});

test('request presentation protection leaves successful credentials and payload bytes untouched', async () => {
  const body = { username: 'owner', password: 'Synthetic entered password!42' };
  const response = { access: 'synthetic-access', refresh: 'synthetic-refresh', login_ticket: 'synthetic-ticket' };
  globalThis.fetch = async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body), body);
    return json(response);
  };
  assert.deepEqual(await request('/auth/admin-login/', { method: 'POST', body }), response);
  assert.equal(body.password, 'Synthetic entered password!42');
});

test('a private response arriving after logout is discarded', async () => {
  setTokens(token(), token());
  let finish;
  globalThis.fetch = () => new Promise(resolve => { finish = resolve; });
  const pending = request('/support/conversations/');
  clearTokens();
  finish(json({ results: [{ text: 'old private history' }] }));
  await assert.rejects(pending, /Sessiya o‘zgargan/);
});

test('logging back into the same user cannot reuse an earlier private response', async () => {
  setTokens(token(), token());
  let finish;
  globalThis.fetch = () => new Promise(resolve => { finish = resolve; });
  const pending = request('/auth/me/');
  clearTokens();
  setTokens(token(), token());
  finish(json({ id: 1, role: 'platform_admin' }));
  await assert.rejects(pending, /Sessiya o‘zgargan/);
});

test('a new login does not join the previous session refresh', async () => {
  setTokens(token(1, 1), token(1));
  const completions = [];
  globalThis.fetch = () => new Promise(resolve => completions.push(resolve));
  const old = refreshAccessToken();
  clearTokens();
  setTokens(token(2, 1), token(2));
  const current = refreshAccessToken();
  assert.equal(completions.length, 2);
  completions[0](json({ access: token(1) }));
  await assert.rejects(old, /Sessiya o‘zgargan/);
  completions[1](json({ access: token(2) }));
  assert.equal(await current, getAccessToken());
});

test('a late retry rejection cannot clear the next session for the same account', async () => {
  const valid = token();
  setTokens(token(1, 1), valid);
  let finishRetry;
  let attempt = 0;
  globalThis.fetch = async url => {
    if (url.endsWith('/token/refresh/')) return json({ access: valid });
    if (++attempt === 1) return json({ detail: 'expired' }, 401);
    return new Promise(resolve => { finishRetry = resolve; });
  };
  const pending = request('/auth/me/');
  while (!finishRetry) await new Promise(resolve => setImmediate(resolve));
  clearTokens();
  setTokens(valid, valid);
  finishRetry(json({ detail: 'revoked old request' }, 401));
  await assert.rejects(pending, /Sessiya o‘zgargan/);
  assert.equal(getAccessToken(), valid);
});

test('tenant selection follows the current token rather than a stale profile cache', async () => {
  setTokens(token(2), token(2));
  localStorage.setItem('ilbi_user', JSON.stringify({ id: 1 }));
  localStorage.setItem('ilbi_active_tenant:1', '111');
  localStorage.setItem('ilbi_active_tenant:2', '222');
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers['X-Tenant-ID'], '222');
    return json([]);
  };
  await request('/sales/');
});

test('financial request key survives retries and regenerates when the payload changes', () => {
  const data = { amount: '100', payment_type: 'cash' };
  const key = getOrCreateRequestKey('tenant:1:checkout', data);
  assert.equal(getOrCreateRequestKey('tenant:1:checkout', { ...data }), key);
  assert.notEqual(getOrCreateRequestKey('tenant:1:checkout', { ...data, amount: '200' }), key);
  assert.notEqual(getOrCreateRequestKey('tenant:2:checkout', data), key);
});


test('support can omit an obsolete tenant selection while retaining account authentication', async () => {
  const access = token();
  setTokens(access, token());
  localStorage.setItem('ilbi_active_tenant:1', '999');
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers['X-Tenant-ID'], undefined);
    assert.equal(options.headers.Authorization, `Bearer ${access}`);
    return json({ results: [] });
  };
  assert.deepEqual(await request('/support/conversations/', { skipTenant: true }), { results: [] });
});


test('list requests retain server pagination, filters, cart ids and cancellation', async () => {
  setTokens(token(), token());
  const controller = new AbortController();
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push(new URL(url, 'http://localhost'));
    // The request has its own deadline signal, which follows the caller's (tested below).
    assert.ok(options.signal instanceof AbortSignal && !options.signal.aborted);
    return json({ results: [], count: 0 });
  };
  await catalogApi.getVariants({ page: 3, page_size: 20, search: 'Cola', category: 7 }, { signal: controller.signal });
  await inventoryApi.getStock({ page: 2, page_size: 25, sort: 'qty_desc', category: 7 }, { signal: controller.signal });
  await inventoryApi.getMovements({ page: 4, page_size: 25, date: 'today', type: 'kirim' }, { signal: controller.signal });
  await catalogApi.getVariants({ ids: '1,77' }, { signal: controller.signal });
  assert.equal(seen[0].searchParams.get('page'), '3');
  assert.equal(seen[0].searchParams.get('page_size'), '20');
  assert.equal(seen[0].searchParams.get('search'), 'Cola');
  assert.equal(seen[1].searchParams.get('sort'), 'qty_desc');
  assert.equal(seen[1].searchParams.get('page_size'), '25');
  assert.equal(seen[2].searchParams.get('page'), '4');
  assert.equal(seen[2].searchParams.get('date'), 'today');
  assert.equal(seen[2].searchParams.get('type'), 'kirim');
  assert.equal(seen[3].searchParams.get('ids'), '1,77');
});

// A fetch that answers only when it is cancelled, as on a stalled connection.
const hang = (url, options) => new Promise((_, reject) => {
  const cancelled = () => reject(options.signal.reason ?? new DOMException('Aborted', 'AbortError'));
  if (options.signal.aborted) cancelled();
  else options.signal.addEventListener('abort', cancelled);
});

test('a request that hears nothing back ends with a clear message instead of loading forever', async () => {
  setTokens(token(), token());
  globalThis.fetch = hang;
  await assert.rejects(request('/catalog/variants/', { timeoutMs: 20 }),
    { code: 'TIMEOUT', status: 0, message: 'Server javob bermadi. Internetni tekshirib, qayta urinib ko‘ring.' });
  // A write may have reached the server, so the person is told to check before trying again.
  await assert.rejects(request('/sales/sales/', { method: 'POST', body: { total: 1 }, timeoutMs: 20 }),
    { code: 'TIMEOUT', message: 'Server javobi kelmadi. Amal bajarilgan bo‘lishi mumkin: natijani tekshirib, keyin qayta urinib ko‘ring.' });
  // Signing in changes nothing that needs checking first, so it is simply tried again.
  await assert.rejects(request('/auth/admin-login/', { method: 'POST', body: { username: 'synthetic', password: 'Synthetic-Only-1!' }, timeoutMs: 20 }),
    { code: 'TIMEOUT', message: 'Server javob bermadi. Internetni tekshirib, qayta urinib ko‘ring.' });
  // Headers that arrive without the rest of the answer end in time too.
  globalThis.fetch = async () => ({ status: 200, ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: () => new Promise(() => {}) });
  await assert.rejects(request('/catalog/variants/', { timeoutMs: 20 }), { code: 'TIMEOUT' });
  assert.ok(getAccessToken(), 'a slow network does not sign anyone out');
});

test('data waits 30 seconds; uploads and files wait 2 minutes', async (t) => {
  setTokens(token(), token());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = hang;
  const data = request('/catalog/variants/');
  const file = request('/inventory/stock/export/', { responseType: 'blob' });
  const upload = request('/catalog/import/', { method: 'POST', body: new FormData() });
  let filesEnded = false;
  Promise.allSettled([file, upload]).then(() => { filesEnded = true; });
  t.mock.timers.tick(29999);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1);
  await assert.rejects(data, { code: 'TIMEOUT' });
  t.mock.timers.tick(89999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(filesEnded, false);
  t.mock.timers.tick(1);
  await assert.rejects(file, { code: 'TIMEOUT' });
  await assert.rejects(upload, { code: 'TIMEOUT' });
});

test('a cancel by the caller stays a cancel and reaches the network request', async () => {
  setTokens(token(), token());
  let passed;
  globalThis.fetch = (url, options) => { passed = options.signal; return hang(url, options); };
  const controller = new AbortController();
  const pending = request('/catalog/variants/', { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(passed.aborted, true);
  const already = new AbortController();
  already.abort();
  await assert.rejects(request('/catalog/variants/', { signal: already.signal }), { name: 'AbortError' });
});

test('a token refresh that hangs ends in time and keeps the session for a retry', async (t) => {
  setTokens(token(1, 1), null, null, false, session);
  const refresh = getRefreshToken();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = hang;
  const pending = refreshAccessToken();
  t.mock.timers.tick(30000);
  await assert.rejects(pending, { code: 'TIMEOUT', status: 0 });
  assert.equal(getRefreshToken(), refresh);
});

test('the support chat on the sign-in page has the same deadline', async () => {
  globalThis.fetch = hang;
  await assert.rejects(publicSupportRequest('/support/guest/', { method: 'POST', body: { text: 'Salom' }, timeoutMs: 20 }),
    { code: 'TIMEOUT', message: /Amal bajarilgan bo‘lishi mumkin/ });
});
