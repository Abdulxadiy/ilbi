import assert from 'node:assert/strict';
import test from 'node:test';

import { parseZReport } from '../src/components/notifications/NotificationParser.js';

// The same lines the server writes when a shift is closed (cashbox_service.py).
const balanced = [
  '📊 *KUNLIK Z-HISOBOT (SMENA YOPILDI)*',
  "🏢 *Do'kon:* Sinov do‘koni",
  '📅 *Sana:* 2026-12-05 | 18:30',
  '👤 *Smenani yopdi:* Ali Valiyev',
  '',
  '💵 *KASSA NAQD PULI:*',
  '• Kutilgan: `1,500,000.00 UZS` | `$20.00`',
  '• Haqiqiy: `1,500,000.00 UZS` | `$20.00`',
  '• Tafovut: `0.00 UZS`',
  "✅ *Tafovut holati:* Tafovut mavjud emas (Kassa to'liq)",
].join('\n');

const short = [
  '📊 *KUNLIK Z-HISOBOT (SMENA YOPILDI)*',
  '🏬 *Do’kon:* Ikkinchi filial',
  '• Kutilgan: `1,500,000.00 UZS` | `$20.00`',
  '• Haqiqiy: `1,450,000.00 UZS` | `$20.00`',
  '• Tafovut: `-50,000.00 UZS` (Kamomad)',
  '⚠️ *Tafovut holati:* Kamomad aniqlandi',
  '⚠️ *Tafovut izohi:* Qaytim noto‘g‘ri berilgan',
].join('\n');

test('a balanced Z-report keeps its shop name and its "all in the till" status', () => {
  const report = parseZReport(balanced);
  assert.equal(report.shop, 'Sinov do‘koni');
  assert.equal(report.seller, 'Ali Valiyev');
  assert.equal(report.cash.diffStatus, "Tafovut mavjud emas (Kassa to'liq)");
  assert.equal(report.tafovut.isZero, true);
});

test('a short till keeps the second shop icon, the warning status and the reason', () => {
  const report = parseZReport(short);
  assert.equal(report.shop, 'Ikkinchi filial');
  assert.equal(report.cash.diffStatus, 'Kamomad aniqlandi');
  assert.equal(report.cash.diffReason, 'Qaytim noto‘g‘ri berilgan');
  assert.equal(report.tafovut.label, 'Kamomad');
});

test('a warning sign sent without the emoji selector still reads as the status', () => {
  const report = parseZReport(short.replace('⚠️ *Tafovut holati:*', '⚠ *Tafovut holati:*'));
  assert.equal(report.cash.diffStatus, 'Kamomad aniqlandi');
});

test('a lone half of an emoji is not taken for the shop icon', () => {
  // Before, the icon list was read one UTF-16 unit at a time, so a broken
  // surrogate in front of the label was accepted as if it were the icon.
  const report = parseZReport(balanced.replace('🏢', '\uDFE2'));
  assert.equal(report.shop, "Do'kon");
});
