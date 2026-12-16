import { parseReleaseFeed } from '../features/updates/releases';

const commit = '0'.repeat(40), sha256 = '0'.repeat(64);
/**
 * Explicit visual/installed-identity test fixture; UpdatesProvider blocks real opening in preview.
 * EXPO_PUBLIC_UPDATE_PREVIEW=1 offers only an old Android build (native update checks); otherwise the
 * packages look like the live list: Android, Windows and Linux, no iPhone.
 */
export function previewReleaseFeed() {
  return parseReleaseFeed(process.env.EXPO_PUBLIC_UPDATE_PREVIEW === '1' ? { schema: 1, mobile: { android: {
    version: '1.0.0', buildNumber: '2', url: '/downloads/mobile/' + commit + '/ILBI-1.0.0-android-2.apk',
    bytes: 42000000, sha256, channel: 'preview',
  } } } : { schema: 1,
    windows: { version: '2.1.9', url: '/downloads/' + commit + '/ILBI-Setup-2.1.9-x64.exe', bytes: 218222024, sha256, channel: 'preview' },
    linux: { version: '2.1.9', url: '/downloads/' + commit + '/ILBI-2.1.9-linux-x64.tar.gz', bytes: 237225251, sha256, channel: 'preview' },
    mobile: { android: { version: '2.2.0', buildNumber: '15', url: '/downloads/mobile/' + commit + '/ILBI-2.2.0-android-15.apk', bytes: 76856493, sha256, channel: 'stable' } },
  });
}
