import assert from 'node:assert/strict';
import test from 'node:test';

import { scrollEdges } from '../src/hooks/useScrollHint.js';

test('a row that fits shows no hint', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 600, clientWidth: 600 }), { left: false, right: false });
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 601, clientWidth: 600 }), { left: false, right: false });
});

test('a longer row shows the edge that still hides categories', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 1200, clientWidth: 600 }), { left: false, right: true });
  assert.deepEqual(scrollEdges({ scrollLeft: 300, scrollWidth: 1200, clientWidth: 600 }), { left: true, right: true });
  assert.deepEqual(scrollEdges({ scrollLeft: 600, scrollWidth: 1200, clientWidth: 600 }), { left: true, right: false });
  // Fractional scroll positions at the very end still count as the end.
  assert.deepEqual(scrollEdges({ scrollLeft: 599.5, scrollWidth: 1200, clientWidth: 600 }), { left: true, right: false });
});
