import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = name => readFileSync(new URL(`../src/pages/${name}.jsx`, import.meta.url), 'utf8');

test('the stock page keeps its tabs and its action buttons on one phone row each', () => {
  const source = page('Inventory');
  assert.match(source, /className="tab-strip"/);
  assert.match(source, /className="action-strip"/);
  // The stock-intake button is the one a phone shows first.
  assert.match(source, /className="action-strip-primary"[\s\S]{0,200}setIntakeModalOpen\(true\)/);
});

test('the shift page keeps its tabs on one phone row', () => {
  assert.match(page('Shifts'), /className="tab-strip"/);
});
