// After a release, a tab still running the previous build asks for script files
// that no longer exist on the server. Vite reports that as `vite:preloadError`.
// Loading the page again brings the current build - at most once a minute, and
// never while offline, so a device without a connection is not sent into a
// reload loop or away from the page it has. Otherwise the error goes on to the
// error screen as before.
const KEY = 'ilbi_stale_build_reload';
const MIN_INTERVAL_MS = 60_000;

export function shouldReloadForStaleBuild({ now = Date.now(), store, online = true } = {}) {
  if (!online) return false;
  try {
    const last = Number(store.getItem(KEY)) || 0;
    if (now - last < MIN_INTERVAL_MS) return false;
    store.setItem(KEY, String(now));
    return true;
  } catch {
    // Without storage there is no way to tell a second attempt from the first.
    return false;
  }
}

export function installStaleBuildReload(target = window) {
  target.addEventListener('vite:preloadError', event => {
    let store;
    try { store = target.sessionStorage; } catch { return; }
    if (!shouldReloadForStaleBuild({ store, online: target.navigator?.onLine !== false })) return;
    event.preventDefault();
    target.location.reload();
  });
}
