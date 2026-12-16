import { useTheme } from './ThemeContext';

/** The purple of the app's hero cards (home "Bugungi savdo", the shift and the app update card). */
export const HERO_LIGHT = '#7A2AD6';
export const HERO_DARK = '#5E1DB0';

/**
 * Good news, money out or a failure, warnings and brand tints. On white, the plain green, red and
 * amber are too faint for text, so their darker shades are used; at night the lighter ones.
 */
export function useTone() {
  const { isDark } = useTheme();
  return isDark ? {
    inText: '#34D399', inBg: 'rgba(52, 211, 153, 0.16)',
    outText: '#F87171', outBg: 'rgba(248, 113, 113, 0.16)',
    warnText: '#FBBF24', warnBg: 'rgba(251, 191, 36, 0.16)',
    tint: 'rgba(194, 155, 255, 0.12)', edge: 'rgba(194, 155, 255, 0.28)',
  } : {
    inText: '#047857', inBg: 'rgba(16, 185, 129, 0.12)',
    outText: '#DC2626', outBg: 'rgba(239, 68, 68, 0.10)',
    warnText: '#B45309', warnBg: 'rgba(245, 158, 11, 0.14)',
    tint: 'rgba(142, 59, 235, 0.08)', edge: 'rgba(142, 59, 235, 0.22)',
  };
}
