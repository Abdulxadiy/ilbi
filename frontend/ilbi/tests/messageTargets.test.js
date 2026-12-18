import assert from 'node:assert/strict';
import test from 'node:test';
import { MESSAGE_TARGETS, messageTargetHints, sharedGroupNote } from '../src/utils/messageTargets.js';

const ready = { telegram_group_set: true, owner_telegram_linked: true, notify_on_sale: true, notify_on_debt: true };

test('each shop picks its own group, the owner or both; there is no off choice here', () => {
  assert.deepEqual(MESSAGE_TARGETS.map((row) => row.value), ['both', 'group', 'personal']);
});

test('a target that reaches someone needs no hint', () => {
  for (const target of ['both', 'group', 'personal']) assert.deepEqual(messageTargetHints(target, ready, 'notify_on_sale'), []);
});

test('hints say why a message would reach no one', () => {
  const noGroup = { ...ready, telegram_group_set: false };
  assert.equal(messageTargetHints('group', noGroup, 'notify_on_sale').length, 1);
  assert.deepEqual(messageTargetHints('personal', noGroup, 'notify_on_sale'), []);
  const unlinked = { ...ready, owner_telegram_linked: false };
  assert.match(messageTargetHints('personal', unlinked, 'notify_on_debt')[0], /@ilbi_bot/);
  assert.equal(messageTargetHints('both', { ...noGroup, owner_telegram_linked: false }, 'notify_on_debt').length, 2);
});

test('a switched-off message says only that', () => {
  const off = { ...ready, telegram_group_set: false, notify_on_sale: false };
  assert.deepEqual(messageTargetHints('both', off, 'notify_on_sale').length, 1);
  assert.match(messageTargetHints('both', off, 'notify_on_sale')[0], /o‘chiq/);
  assert.deepEqual(messageTargetHints('both', off, 'notify_on_debt').length, 1);
});

test('one group used by several shops is pointed out by name', () => {
  assert.equal(sharedGroupNote([]), '');
  assert.equal(sharedGroupNote(undefined), '');
  assert.match(sharedGroupNote(['Ara2']), /«Ara2» do‘konida ham ulangan/);
  assert.match(sharedGroupNote(['A', 'B']), /«A», «B»/);
});
