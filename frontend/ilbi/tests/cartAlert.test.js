import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CART_ALERT_LINES,
  CART_ALERT_QUEUE,
  cartAlertItems,
  queueCartAlert,
  readCartAlerts,
  readCartWatch,
  retryLater,
  sendCartAlerts,
  watchCart,
  writeCartWatch,
  cartAlertHints,
} from '../src/utils/cartAlert.js';

class Storage {
  data = new Map();
  get length() { return this.data.size; }
  key(index) { return [...this.data.keys()][index] ?? null; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
beforeEach(() => {
  globalThis.localStorage = new Storage();
  globalThis.sessionStorage = new Storage();
});

const price = (item) => Number(item.customPrice ?? item.variant.price_recommended);
const line = (id, quantity, customPrice) => ({ variant: { id, price_recommended: 1000 * id }, quantity, customPrice });
const failure = (status) => Object.assign(new Error('failed'), { status });

test('each item is remembered at the most it reached, with its latest price', () => {
  let watch = watchCart([], [line(1, 3), line(2, 1)], price);
  watch = watchCart(watch, [line(1, 1, 900)], price); // two taken off, price lowered
  assert.deepEqual(watch, [{ id: 1, quantity: 3, price: 900 }, { id: 2, quantity: 1, price: 2000 }]);
  // Typed in a field: '' is nothing, a weight keeps its decimals.
  watch = watchCart(watch, [line(1, ''), line(3, 0.25)], price);
  assert.deepEqual(watch.map((row) => row.quantity), [3, 1, 0.25]);
});

test('the report lists everything the cart held, as the server takes it', () => {
  const watch = watchCart([], [line(1, 2), line(2, 1)], price);
  assert.deepEqual(cartAlertItems(watch, [line(2, 4, '1999.999'), line(3, 0.1 + 0.2)], price), [
    { product_variant_id: 1, quantity: 2, unit_price: 1000 },
    { product_variant_id: 2, quantity: 4, unit_price: 2000 },
    { product_variant_id: 3, quantity: 0.3, unit_price: 3000 },
  ]);
  // A line that never had a quantity is left out; nothing broken reaches the server.
  assert.deepEqual(cartAlertItems([{ id: 'x' }, null], [line(5, 0), { variant: {} }], price), []);
  const many = Array.from({ length: CART_ALERT_LINES + 5 }, (_, index) => line(index + 1, 1));
  assert.equal(cartAlertItems([], many, price).length, CART_ALERT_LINES);
});

test('what the cart held is kept per account and shop', () => {
  writeCartWatch(41, 7, [{ id: 1, quantity: 2, price: 5 }]);
  assert.deepEqual(readCartWatch(41, 7), [{ id: 1, quantity: 2, price: 5 }]);
  assert.deepEqual(readCartWatch(41, 8), []);
  assert.deepEqual(readCartWatch(42, 7), []);
  localStorage.setItem('ilbi_account_draft:41:7:pos_cart_watch', '{"broken": true}');
  assert.deepEqual(readCartWatch(41, 7), []);
});

test('reports wait in a short queue, newest kept', () => {
  for (let index = 0; index < CART_ALERT_QUEUE + 3; index += 1) {
    queueCartAlert(41, 7, { client_key: `k${index}`, reason: 'cleared', items: [{ product_variant_id: 1, quantity: 1, unit_price: 1 }] });
  }
  const queue = readCartAlerts(41, 7);
  assert.equal(queue.length, CART_ALERT_QUEUE);
  assert.equal(queue[0].client_key, 'k3');
  assert.deepEqual(readCartAlerts(41, 8), []);
});

test('only failures that can pass later are retried', () => {
  for (const status of [0, 401, 408, 409, 425, 429, 500, 502, 503]) assert.equal(retryLater(failure(status)), true, status);
  for (const status of [400, 403, 404, 405, 413]) assert.equal(retryLater(failure(status)), false, status);
  assert.equal(retryLater(new Error('no status')), true);
});

test('sending goes oldest first, drops refusals and stops at the first failure worth retrying', async () => {
  const items = [{ product_variant_id: 1, quantity: 1, unit_price: 1 }];
  for (const key of ['a', 'b', 'c', 'd']) queueCartAlert(41, 7, { client_key: key, reason: 'emptied', items });
  const outcomes = { a: null, b: failure(400), c: failure(503), d: null };
  const seen = [];
  const sent = await sendCartAlerts(41, 7, async (alert) => {
    seen.push(alert);
    if (outcomes[alert.client_key]) throw outcomes[alert.client_key];
    return { created: true };
  });
  assert.equal(sent, 1);
  assert.deepEqual(seen.map((alert) => alert.client_key), ['a', 'b', 'c']);
  assert.deepEqual(Object.keys(seen[0]).sort(), ['client_key', 'items', 'reason']);
  // The refused report is gone; the one that met a busy server waits with the rest.
  assert.deepEqual(readCartAlerts(41, 7).map((alert) => alert.client_key), ['c', 'd']);
  outcomes.c = null;
  assert.equal(await sendCartAlerts(41, 7, async () => ({ created: false })), 2);
  assert.deepEqual(readCartAlerts(41, 7), []);
});

test('one round at a time, and a queue that cannot shrink does not loop', async () => {
  const items = [{ product_variant_id: 1, quantity: 1, unit_price: 1 }];
  queueCartAlert(41, 7, { client_key: 'only', reason: 'cleared', items });
  let release;
  let calls = 0;
  const first = sendCartAlerts(41, 7, () => { calls += 1; return new Promise((resolve) => { release = resolve; }); });
  assert.equal(await sendCartAlerts(41, 7, async () => { calls += 1; }), 0);
  release({});
  assert.equal(await first, 1);
  assert.equal(calls, 1);

  queueCartAlert(41, 7, { client_key: 'stuck', reason: 'cleared', items });
  const setItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => { if (!key.endsWith(':pos_cart_alerts')) setItem(key, value); };
  calls = 0;
  assert.equal(await sendCartAlerts(41, 7, async () => { calls += 1; }), 1);
  assert.equal(calls, 1);
  assert.equal(await sendCartAlerts(null, 7, async () => { calls += 1; }), 0);
});

test('the settings say when a chosen target reaches no one', () => {
  assert.deepEqual(cartAlertHints('none', {}), []);
  assert.equal(cartAlertHints('both', { telegram_group_set: false, owner_telegram_linked: false }).length, 2);
  assert.match(cartAlertHints('group', { telegram_group_set: false, owner_telegram_linked: true })[0], /Guruh yoki kanal IDsi/);
  assert.match(cartAlertHints('personal', { telegram_group_set: true, owner_telegram_linked: false })[0], /@ilbi_bot/);
  assert.deepEqual(cartAlertHints('both', { telegram_group_set: true, owner_telegram_linked: true }), []);
});
