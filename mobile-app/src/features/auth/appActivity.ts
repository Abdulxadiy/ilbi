import AsyncStorage from '@react-native-async-storage/async-storage';

// After this long without a touch the app locks (AppLock.tsx) and opens again
// with a fingerprint, or with the password by signing in again.
export const IDLE_LOCK_MS = 2 * 60 * 60 * 1000;
const activityKey = 'ilbi_last_activity';
const SAVE_EVERY_MS = 60 * 1000;
// Phone clocks are corrected by seconds now and then. A clock turned back further
// than this would hide the time the app went unused, so it counts as too long.
const CLOCK_SLACK_MS = 5 * 60 * 1000;

let lastUse: number | null = null;
let lastSteady = NaN;
let saved: number | null = null;
let restoring: Promise<void> | null = null;

// The steady clock only moves forward while the app runs, whatever the phone's
// clock is set to; the phone's clock also counts sleep and app restarts.
const steadyNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : NaN);

/** Keeps the last use on the phone, so it survives the app being closed. */
export function saveActivity() {
  if (lastUse === null || lastUse === saved) return;
  saved = lastUse;
  void AsyncStorage.setItem(activityKey, String(lastUse)).catch(() => {});
}

/** The person used the app now. It is saved at most once a minute, or at once with `save`. */
export function markActive(options: { save?: boolean } = {}) {
  lastUse = Date.now();
  lastSteady = steadyNow();
  if (options.save || saved === null || Math.abs(lastUse - saved) >= SAVE_EVERY_MS) saveActivity();
}

/** Reads the last use saved before the app was closed, unless this run already knows a later one. */
export function restoreActivity(): Promise<void> {
  restoring ??= AsyncStorage.getItem(activityKey).then(value => {
    const stored = Number(value);
    if (lastUse === null && Number.isFinite(stored) && stored > 0) { lastUse = saved = stored; lastSteady = NaN; }
  }, () => {});
  return restoring;
}

export const activityKnown = () => lastUse !== null;

/** How long the app has gone unused. Nothing recorded yet counts as just used. */
export function idleFor(now = Date.now()): number {
  if (lastUse === null) return 0;
  if (now < lastUse - CLOCK_SLACK_MS) return Infinity;
  const steady = steadyNow() - lastSteady;
  return Math.max(now - lastUse, Number.isFinite(steady) ? steady : 0);
}

export function forgetActivityForTests() {
  lastUse = saved = null;
  lastSteady = NaN;
  restoring = null;
}
