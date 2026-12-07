import assert from 'node:assert/strict';
import test from 'node:test';

import { backupStatus, sizeText } from '../src/components/platform/backupStatus.js';

const now = Date.parse('2026-12-07T05:00:00Z');
const at = '2026-12-06T22:38:10+00:00'; // 07.12.2026 03:38 in Tashkent
const runUrl = 'https://github.com/example/ilbi/actions/runs/123456';
const good = { status: 'ok', at, offsite: 'ok', name: 'ilbi-data-20261206T223705Z-0123456789ab.tar.gpg', bytes: 52 * 1024 ** 2, kept: 9, removed: 1, disk_free: 30 * 1024 ** 3, disk_total: 80 * 1024 ** 3, run_url: runUrl };
const drill = { status: 'ok', at: '2026-12-01T23:20:00+00:00', tables: 120, seconds: 41 };
const texts = status => status.lines.map(line => line.text).join('\n');

test('sizes are written with one decimal and the site’s decimal comma', () => {
  assert.equal(sizeText(52 * 1024 ** 2), '52,0 MB');
  assert.equal(sizeText(1.25 * 1024 ** 3), '1,3 GB');
  assert.equal(sizeText(2048), '2,0 KB');
  assert.equal(sizeText(512), '512 B');
  assert.equal(sizeText(null), '—');
});

test('nothing reported yet says when the first backup runs', () => {
  const status = backupStatus({ last: null, last_ok: null, drill: null, stale_hours: 26 }, now);
  assert.equal(status.tone, 'muted');
  assert.equal(status.title, 'Hali zaxira natijasi kelmagan');
  assert.match(texts(status), /03:37/);
  assert.match(texts(status), /Tiklash sinovi hali o‘tkazilmagan/);
  assert.equal(backupStatus(undefined, now).tone, 'muted');
});

test('a fresh good backup with an off-server copy and a passed drill is all green', () => {
  const status = backupStatus({ last: good, last_ok: good, drill, stale_hours: 26 }, now);
  assert.equal(status.tone, 'ok');
  assert.equal(status.title, 'Oxirgi zaxira: 07.12.2026 03:38, 52,0 MB');
  assert.match(texts(status), /Serverdan tashqari nusxa: bor/);
  assert.match(texts(status), /Serverda 9 ta nusxa saqlanmoqda, diskda 38% bo‘sh\./);
  assert.match(texts(status), /Tiklash sinovi: 02\.12\.2026 04:20, o‘tdi \(120 ta jadval, 41 soniya\)/);
  assert.equal(status.runUrl, runUrl);
});

test('no off-server storage is a warning with where to set it up', () => {
  const status = backupStatus({ last: { ...good, offsite: 'missing' }, last_ok: good, drill, stale_hours: 26 }, now);
  assert.equal(status.tone, 'warning');
  assert.match(texts(status), /sozlanmagan.*ops\/README\.md/);
});

test('a failed off-server copy, an old backup and a failed drill are errors', () => {
  const copy = backupStatus({ last: { ...good, offsite: 'failed', offsite_detail: 'AccessDenied' }, last_ok: good, drill, stale_hours: 26 }, now);
  assert.equal(copy.tone, 'error');
  assert.match(texts(copy), /ko‘chirilmadi: AccessDenied/);

  const old = backupStatus({ last: good, last_ok: good, drill, stale_hours: 26 }, now + 30 * 3600 * 1000);
  assert.equal(old.tone, 'error');
  assert.match(texts(old), /^36 soatdan beri yangi zaxira yo‘q/m);

  const failedDrill = backupStatus({ last: good, last_ok: good, drill: { status: 'failed', at, detail: 'Tiklangan bazada juda kam jadval bor (3).' }, stale_hours: 26 }, now);
  assert.equal(failedDrill.tone, 'error');
  assert.match(texts(failedDrill), /Tiklash sinovi o‘tmadi \(07\.12\.2026 03:38\): Tiklangan bazada/);
});

test('a failed attempt shows its reason and the last good backup', () => {
  const failed = backupStatus({ last: { status: 'failed', at, detail: 'pg_dump: connection refused', run_url: runUrl }, last_ok: { at: '2026-12-05T22:38:00+00:00', bytes: 50 * 1024 ** 2 }, drill: null, stale_hours: 26 }, now);
  assert.equal(failed.tone, 'error');
  assert.equal(failed.title, 'Oxirgi urinish xato: 07.12.2026 03:38');
  assert.match(texts(failed), /Sabab: pg_dump: connection refused/);
  assert.match(texts(failed), /Oxirgi muvaffaqiyatli zaxira: 06\.12\.2026 03:38, 50,0 MB\./);

  const busy = backupStatus({ last: { status: 'busy', at }, last_ok: null, drill: null, stale_hours: 26 }, now);
  assert.match(texts(busy), /band bo‘ldi/);
  assert.match(texts(busy), /Muvaffaqiyatli zaxira hali yo‘q\./);
  assert.equal(busy.runUrl, null);
});
