import assert from 'node:assert/strict';
import test from 'node:test';
import { rememberIntroSeen, shouldShowIntro } from '../src/utils/introSeen.js';

function memoryStore() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), values };
}

test('the opening animation greets a browser once', () => {
  const store = memoryStore();
  assert.equal(shouldShowIntro(store), true);
  rememberIntroSeen(store);
  assert.equal(shouldShowIntro(store), false);
  assert.deepEqual([...store.values], [['ilbi_intro_seen', '1']]);
});

test('a browser without storage still opens the sign-in page', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(shouldShowIntro(blocked), true);
  assert.doesNotThrow(() => rememberIntroSeen(blocked));
});

test('other saved values do not hide the animation', () => {
  const store = memoryStore();
  store.setItem('ilbi_intro_seen', 'true');
  assert.equal(shouldShowIntro(store), true);
});
