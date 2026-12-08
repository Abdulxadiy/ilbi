import assert from 'node:assert/strict';
import test from 'node:test';

import { tileHue, tileInitials } from '../src/utils/productTile.js';

test('tile initials take the first letters of the first two words', () => {
  assert.equal(tileInitials('Coca-Cola 1,5 l'), 'C1');
  assert.equal(tileInitials('Kungaboqar yog‘i 1 l'), 'KY');
  assert.equal(tileInitials('Non'), 'NO');
  assert.equal(tileInitials('«Shirin» pechene'), 'SP');
  assert.equal(tileInitials('  '), '?');
  assert.equal(tileInitials(null), '?');
});

test('the same name always gets the same colour', () => {
  assert.equal(tileHue('Sut 1 l'), tileHue('Sut 1 l'));
  assert.ok(tileHue('Sut 1 l') >= 0 && tileHue('Sut 1 l') < 360);
  assert.notEqual(tileHue('Sut 1 l'), tileHue('Non'));
});
