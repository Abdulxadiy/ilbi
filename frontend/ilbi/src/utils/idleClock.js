// The idle clock of a browser sign-in. All open tabs share one "last activity"
// time through localStorage, so working in one tab keeps the others signed in,
// and leaving the computer signs all of them out together.
export const ACTIVITY_KEY = 'ilbi_last_activity';
export const WARNING_SECONDS = 60;

/** What the clock says at `now`: stay, warn (with the seconds left) or leave. */
export function idleState(now, lastActivity, idleSeconds, warningSeconds = WARNING_SECONDS) {
  if (!(idleSeconds > 0) || !(lastActivity > 0)) return { state: 'active', secondsLeft: Infinity };
  const secondsLeft = Math.ceil((lastActivity + idleSeconds * 1000 - now) / 1000);
  if (secondsLeft <= 0) return { state: 'expired', secondsLeft: 0 };
  // A limit shorter than two warnings would warn almost all the time.
  const warnFrom = Math.min(warningSeconds, Math.floor(idleSeconds / 2));
  return { state: secondsLeft <= warnFrom ? 'warning' : 'active', secondsLeft };
}

export function readSharedActivity(store) {
  const value = Number(store.getItem(ACTIVITY_KEY));
  return Number.isFinite(value) && value > 0 ? value : 0;
}
