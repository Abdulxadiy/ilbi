import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_PRESETS } from '../src/components/employees/rolePresets.js';

test('ROLE_PRESETS defines all standard roles with required properties', () => {
  assert.equal(ROLE_PRESETS.length, 8, 'There should be 8 role presets');
  const expectedKeys = [
    'kassir',
    'katta_kassir',
    'omborchi',
    'bosh_omborchi',
    'menejer',
    'buxgalter',
    'operator',
    'administrator',
  ];

  for (const key of expectedKeys) {
    const preset = ROLE_PRESETS.find((p) => p.key === key);
    assert.ok(preset, `Preset ${key} should exist`);
    assert.ok(preset.label, `Preset ${key} should have a label`);
    assert.ok(preset.description, `Preset ${key} should have a description`);
    assert.ok(Array.isArray(preset.permissions) && preset.permissions.length > 0, `Preset ${key} should have permissions`);
  }
});

test('menejer preset includes management permissions', () => {
  const menejer = ROLE_PRESETS.find((p) => p.key === 'menejer');
  assert.equal(menejer.label, 'Menejer');
  assert.ok(menejer.permissions.includes('view_dashboard'));
  assert.ok(menejer.permissions.includes('view_reports'));
  assert.ok(menejer.permissions.includes('void_sale'));
  assert.ok(menejer.permissions.includes('manage_counterparty'));
});

test('administrator preset includes all 25 permissions', () => {
  const admin = ROLE_PRESETS.find((p) => p.key === 'administrator');
  assert.equal(admin.label, 'Administrator');
  assert.equal(admin.permissions.length, 25);
});

test('cashier presets may count a stocktake but not change stock', () => {
  for (const key of ['kassir', 'katta_kassir']) {
    const preset = ROLE_PRESETS.find((p) => p.key === key);
    assert.ok(preset.permissions.includes('count_stock'), `${key} should count stocktakes`);
    assert.ok(!preset.permissions.includes('adjust_stock'), `${key} must not adjust stock`);
    assert.ok(!preset.permissions.includes('view_stock'), `${key} counts blind`);
  }
});

test('only the manager preset may set credit limits and confirm sales past them', () => {
  for (const preset of ROLE_PRESETS) {
    assert.equal(preset.permissions.includes('manage_debt_limit'), preset.key === 'menejer', preset.key);
  }
});

test('only the senior cashier and manager presets may give discounts at the till', () => {
  for (const preset of ROLE_PRESETS) {
    assert.equal(preset.permissions.includes('give_discount'), ['katta_kassir', 'menejer'].includes(preset.key), preset.key);
  }
});

test('the warehouse presets and the manager may set minimum stock and the reorder rule', () => {
  for (const preset of ROLE_PRESETS) {
    const allowed = ['omborchi', 'bosh_omborchi', 'menejer'].includes(preset.key);
    assert.equal(preset.permissions.includes('manage_stock_norms'), allowed, preset.key);
    if (allowed) assert.ok(preset.permissions.includes('view_stock'), `${preset.key} sees the stock it plans`);
  }
});

test('only the manager preset may set up promotions; the till applies them for everyone', () => {
  for (const preset of ROLE_PRESETS) {
    assert.equal(preset.permissions.includes('manage_promotions'), preset.key === 'menejer', preset.key);
  }
});
