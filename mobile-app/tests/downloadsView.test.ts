import { appStatus, checkedLabel, offered, releaseMeta, sizeLabel } from '../src/features/updates/downloadsView';
import { parseReleaseFeed } from '../src/features/updates/releases';

const commit = '0'.repeat(40), sha256 = '0'.repeat(64);
const feed = parseReleaseFeed({ schema: 1,
  windows: { version: '2.1.9', url: `/downloads/${commit}/ILBI-Setup-2.1.9-x64.exe`, bytes: 218222024, sha256, channel: 'preview' },
  mobile: { android: { version: '2.2.0', buildNumber: '15', url: `/downloads/mobile/${commit}/ILBI-2.2.0-android-15.apk`, bytes: 76856493, sha256, channel: 'stable' } },
});

test('only offered packages get a card, Android first, never an empty iPhone card', () => {
  expect(offered(feed).map(row => row.platform)).toEqual(['android', 'windows']);
  expect(offered(null)).toEqual([]);
});

test('sizes and package lines read like the website', () => {
  expect(sizeLabel(76856493)).toBe('73.3 MB');
  expect(sizeLabel(null)).toBe('');
  expect(releaseMeta(feed.android!, 'APK')).toBe('v2.2.0 · 73.3 MB · APK');
  expect(releaseMeta(feed.windows!, 'Setup')).toBe('v2.1.9 · 208.1 MB · Setup');
});

test('the app card tells a browser, a current app, an old app and an unknown platform apart', () => {
  const base = { feed, candidate: null, error: '', loading: false };
  const installed = { platform: 'android' as const, version: '2.2.0', buildNumber: '15' };
  expect(appStatus({ ...base, installed: null }).kind).toBe('browser');
  expect(appStatus({ ...base, installed }).kind).toBe('latest');
  expect(appStatus({ ...base, installed, error: 'Tarmoq yo‘q' }).kind).toBe('unconfirmed');
  expect(appStatus({ ...base, installed, candidate: feed.android })).toEqual({ kind: 'update', release: feed.android });
  expect(appStatus({ ...base, installed: { platform: 'ios', version: '2.2.0', buildNumber: '11' } }).kind).toBe('unknown');
  expect(appStatus({ ...base, feed: null, loading: true, installed }).kind).toBe('checking');
});

test('the last check is told in Tashkent time', () => {
  const now = Date.parse('2026-12-16T03:50:00Z');
  expect(checkedLabel(Date.parse('2026-12-16T03:47:00Z'), now)).toBe('Bugun 08:47');
  expect(checkedLabel(Date.parse('2026-12-15T16:10:00Z'), now)).toBe('Kecha 21:10');
  expect(checkedLabel(Date.parse('2026-12-12T04:05:00Z'), now)).toBe('12.12 09:05');
  expect(checkedLabel(null, now)).toBe('');
});
