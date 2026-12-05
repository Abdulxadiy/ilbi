import assert from 'node:assert/strict';
import test from 'node:test';
import { installStaleBuildReload, shouldReloadForStaleBuild } from '../src/utils/staleBuildReload.js';

function memoryStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}

function fakeWindow({ online = true, store = memoryStore() } = {}) {
  const listeners = {};
  const target = {
    reloads: 0,
    navigator: { onLine: online },
    location: { reload: () => { target.reloads += 1; } },
    addEventListener: (name, listener) => { listeners[name] = listener; },
    fail: () => {
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      listeners['vite:preloadError'](event);
      return event.prevented;
    },
  };
  Object.defineProperty(target, 'sessionStorage', { get: () => { if (!store) throw new Error('blocked'); return store; } });
  return target;
}

test('a missing script file of an old build reloads the page once', () => {
  const page = fakeWindow();
  installStaleBuildReload(page);
  assert.equal(page.fail(), true, 'the first failure is handled');
  assert.equal(page.reloads, 1);
  // The same failure straight after the reload is a real fault: no second reload, the error screen shows.
  assert.equal(page.fail(), false);
  assert.equal(page.reloads, 1);
});

test('a later release can reload the same tab again', () => {
  const store = memoryStore();
  assert.equal(shouldReloadForStaleBuild({ now: 1_000_000, store }), true);
  assert.equal(shouldReloadForStaleBuild({ now: 1_030_000, store }), false);
  assert.equal(shouldReloadForStaleBuild({ now: 1_060_000, store }), true);
});

test('an offline device keeps the page it has', () => {
  const page = fakeWindow({ online: false });
  installStaleBuildReload(page);
  assert.equal(page.fail(), false);
  assert.equal(page.reloads, 0);
});

test('a browser that blocks storage is never reloaded', () => {
  const page = fakeWindow({ store: null });
  installStaleBuildReload(page);
  assert.equal(page.fail(), false);
  assert.equal(page.reloads, 0);
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => {} };
  assert.equal(shouldReloadForStaleBuild({ store: broken }), false);
});
