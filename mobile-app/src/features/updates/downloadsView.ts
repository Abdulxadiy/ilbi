import type { InstalledApp, Release, ReleaseFeed, ReleasePlatform } from './releases';

/** What each official package is for, in the order the downloads screen lists them. */
export const PLATFORMS: { platform: ReleasePlatform; name: string; hint: string; file: string }[] = [
  { platform: 'android', name: 'Android', hint: 'Telefon va planshet', file: 'APK' },
  { platform: 'windows', name: 'Windows', hint: 'Kompyuter · 64 bit', file: 'Setup' },
  { platform: 'linux', name: 'Linux', hint: 'Kompyuter · x86_64', file: 'tar.gz' },
  { platform: 'ios', name: 'iPhone va iPad', hint: 'App Store', file: '' },
];

/** Only packages the server really offers: a system with nothing to download gets no card. */
export const offered = (feed: ReleaseFeed | null) => PLATFORMS.filter(row => feed?.[row.platform]);

/** "73.3 MB", the way the website's downloads page writes it. */
export const sizeLabel = (bytes: number | null) => bytes && bytes > 0 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : '';

/** One line under a package: version, size and file kind. */
export function releaseMeta(release: Release, file: string) {
  return ['v' + release.version, sizeLabel(release.bytes), release.kind === 'store' ? '' : file].filter(Boolean).join(' · ');
}

/** The state of the app on this phone, for the card at the top. */
export type AppStatus =
  | { kind: 'update'; release: Release }
  | { kind: 'latest' }
  | { kind: 'unconfirmed' }
  | { kind: 'checking' }
  | { kind: 'unknown' }
  | { kind: 'browser' };

export function appStatus({ installed, feed, candidate, error, loading }: { installed: InstalledApp | null; feed: ReleaseFeed | null; candidate: Release | null; error: string; loading: boolean }): AppStatus {
  if (!installed) return { kind: 'browser' };
  if (candidate) return { kind: 'update', release: candidate };
  if (feed?.[installed.platform]) return error ? { kind: 'unconfirmed' } : { kind: 'latest' };
  if (!feed && loading) return { kind: 'checking' };
  return { kind: 'unknown' };
}

const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hour12: false });
const day = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit' });

/** "Bugun 08:47", "Kecha 21:10" or "12.12 09:05", in Tashkent time. */
export function checkedLabel(at: number | null, now = Date.now()) {
  if (!at || !Number.isFinite(at)) return '';
  const key = (time: number) => day.format(new Date(time));
  const when = key(at) === key(now) ? 'Bugun' : key(at) === key(now - 86400000) ? 'Kecha' : key(at);
  return when + ' ' + clock.format(new Date(at));
}
