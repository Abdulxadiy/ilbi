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

// Every permission a shop can give (39, with the three staff-pay rights). Hiring and granting stay with the owner and the deputy.
const ALL_ASSIGNABLE = new Set(ROLE_PRESETS.flatMap((preset) => preset.permissions));

test('administrator preset holds every assignable permission', () => {
  const admin = ROLE_PRESETS.find((p) => p.key === 'administrator');
  assert.equal(admin.label, 'Administrator');
  assert.equal(admin.permissions.length, 39);
  assert.equal(new Set(admin.permissions).size, 39);
  for (const code of ALL_ASSIGNABLE) assert.ok(admin.permissions.includes(code), code);
  for (const code of ['count_stock', 'manage_stock_norms', 'give_discount', 'manage_promotions', 'use_bonus', 'manage_bonus', 'pay_supplier', 'manage_settings']) {
    assert.ok(admin.permissions.includes(code), code);
  }
});

test('the warehouse presets and the manager also count stocktakes', () => {
  for (const key of ['omborchi', 'bosh_omborchi', 'menejer']) {
    assert.ok(ROLE_PRESETS.find((p) => p.key === key).permissions.includes('count_stock'), key);
  }
});

test('cashier presets may count a stocktake but not change stock', () => {
  for (const key of ['kassir', 'katta_kassir']) {
    const preset = ROLE_PRESETS.find((p) => p.key === key);
    assert.ok(preset.permissions.includes('count_stock'), `${key} should count stocktakes`);
    assert.ok(!preset.permissions.includes('adjust_stock'), `${key} must not adjust stock`);
    assert.ok(!preset.permissions.includes('view_stock'), `${key} counts blind`);
  }
});

test('only the manager and administrator presets may set credit limits and confirm sales past them', () => {
  for (const preset of ROLE_PRESETS) {
    assert.equal(preset.permissions.includes('manage_debt_limit'), ['menejer', 'administrator'].includes(preset.key), preset.key);
  }
});

test('only the senior cashier, manager and administrator presets may give discounts at the till', () => {
  for (const preset of ROLE_PRESETS) {
    assert.equal(preset.permissions.includes('give_discount'), ['katta_kassir', 'menejer', 'administrator'].includes(preset.key), preset.key);
  }
});

test('the warehouse presets and the manager may set minimum stock and the reorder rule', () => {
  for (const preset of ROLE_PRESETS) {
    const allowed = ['omborchi', 'bosh_omborchi', 'menejer', 'administrator'].includes(preset.key);
    assert.equal(preset.permissions.includes('manage_stock_norms'), allowed, preset.key);
    if (allowed) assert.ok(preset.permissions.includes('view_stock'), `${preset.key} sees the stock it plans`);
  }
});

test('only the manager and administrator presets may set up promotions; the till applies them for everyone', () => {
  for (const preset of ROLE_PRESETS) {
    assert.equal(preset.permissions.includes('manage_promotions'), ['menejer', 'administrator'].includes(preset.key), preset.key);
  }
});
