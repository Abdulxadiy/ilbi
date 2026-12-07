import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ConfirmDialog from '../common/ConfirmDialog';
import { useAuth } from '../../hooks/useAuth';
import { getAccessToken, isTokenExpired, refreshAccessToken, usesCookieSession, webSessionFacts } from '../../api/client';
import { localStore } from '../../utils/brandStorage.js';
import { ACTIVITY_KEY, idleState, readSharedActivity } from '../../utils/idleClock.js';

const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
const SHARE_EVERY_MS = 5000;

/**
 * Signs a browser out after the idle limit the server gave this sign-in, with a
 * one-minute warning first. The server enforces the same limit by itself for a
 * closed tab; this guard covers a tab left open on an unattended computer.
 */
export default function WebIdleGuard() {
  const { isAuthenticated, logout, sessionId } = useAuth();
  const navigate = useNavigate();
  const [secondsLeft, setSecondsLeft] = useState(null);
  const lastActivity = useRef(0);
  const lastShared = useRef(0);
  const active = usesCookieSession() && isAuthenticated;

  const noteActivity = useCallback(() => {
    const now = Date.now();
    lastActivity.current = now;
    if (now - lastShared.current >= SHARE_EVERY_MS) {
      lastShared.current = now;
      localStore.setItem(ACTIVITY_KEY, String(now));
      // The server counts idleness from the last renewal: renew while the person works.
      if (isTokenExpired(getAccessToken())) void refreshAccessToken().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    // Signing in is activity; a page reload continues the clock the tabs share.
    const shared = readSharedActivity(localStore);
    const limit = webSessionFacts()?.idleSeconds || 0;
    if (!shared || idleState(Date.now(), shared, limit).state === 'expired') {
      lastShared.current = 0;
      noteActivity();
    } else lastActivity.current = shared;

    const check = () => {
      const facts = webSessionFacts();
      if (!facts) return;
      const latest = Math.max(lastActivity.current, readSharedActivity(localStore));
      const { state, secondsLeft: left } = idleState(Date.now(), latest, facts.idleSeconds);
      if (state === 'expired') {
        setSecondsLeft(null);
        logout({ reason: 'idle' });
        navigate('/login', { replace: true });
      } else setSecondsLeft(state === 'warning' ? left : null);
    };
    const onActivity = (event) => { if (event.isTrusted) noteActivity(); };
    const timer = setInterval(check, 1000);
    for (const name of EVENTS) window.addEventListener(name, onActivity, { passive: true, capture: true });
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      clearInterval(timer);
      for (const name of EVENTS) window.removeEventListener(name, onActivity, { capture: true });
      document.removeEventListener('visibilitychange', check);
    };
  }, [active, sessionId, logout, navigate, noteActivity]);

  if (!active || secondsLeft === null) return null;
  const stay = () => { lastShared.current = 0; noteActivity(); setSecondsLeft(null); };
  return (
    <ConfirmDialog
      isOpen
      options={{
        title: 'Sessiya yopilmoqda',
        message: `Uzoq vaqt harakat bo‘lmadi. Xavfsizlik uchun ${secondsLeft} soniyadan keyin tizimdan chiqarilasiz.`,
        confirmText: 'Ishni davom ettirish',
        cancelText: 'Hozir chiqish',
        type: 'warning',
        dismissOnBackdrop: false,
      }}
      onConfirm={stay}
      // Closing the warning any other way is the person at work, not a wish to leave.
      onDismiss={stay}
      onCancel={() => { setSecondsLeft(null); logout(); navigate('/login', { replace: true }); }}
    />
  );
}
