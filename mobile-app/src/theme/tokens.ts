export type ThemeMode = 'light' | 'dark';

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceSecondary: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  textMuted: string;
  border: string;
  borderSubtle: string;
  primaryAction: string;
  primaryActionBg: string;
  primaryActionText: string;
  secondaryAction: string;
  secondaryActionText: string;
  danger: string;
  dangerSurface: string;
  success: string;
  successSurface: string;
  warning: string;
  warningSurface: string;
  paperBackground: string;
  paperText: string;
  scrim: string;
  card: string;
}

export const lightColors: ThemeColors = {
  background: '#F5F4F9',
  surface: '#FFFFFF',
  surfaceSecondary: '#FAF9FD',
  text: '#1C1830',
  textSecondary: '#4A4560',
  textTertiary: '#8A84A0',
  textMuted: '#8A84A0',
  border: '#E7E5EE',
  borderSubtle: '#F0EEF5',
  primaryAction: '#8E3BEB',
  primaryActionBg: '#8E3BEB',
  primaryActionText: '#FFFFFF',
  secondaryAction: '#FFFFFF',
  secondaryActionText: '#1C1830',
  danger: '#EF4444',
  dangerSurface: '#FEE2E2',
  success: '#10B981',
  successSurface: '#D1FAE5',
  warning: '#F59E0B',
  warningSurface: '#FEF3C7',
  paperBackground: '#FFFFFF',
  paperText: '#0B0909',
  scrim: 'rgba(28, 24, 48, 0.45)',
  card: '#FFFFFF',
};

export const darkColors: ThemeColors = {
  background: '#100D17',
  surface: '#18141F',
  surfaceSecondary: '#221C2E',
  text: '#F2EEF8',
  textSecondary: '#BDB5CC',
  textTertiary: '#8A82A0',
  textMuted: '#8A82A0',
  border: '#2C2538',
  borderSubtle: '#1E1929',
  primaryAction: '#C29BFF',
  primaryActionBg: '#C29BFF',
  primaryActionText: '#140E1F',
  secondaryAction: '#18141F',
  secondaryActionText: '#F2EEF8',
  danger: '#EF4444',
  dangerSurface: '#451A1A',
  success: '#10B981',
  successSurface: '#064E3B',
  warning: '#F59E0B',
  warningSurface: '#78350F',
  paperBackground: '#FFFFFF',
  paperText: '#0B0909',
  scrim: 'rgba(0, 0, 0, 0.75)',
  card: '#18141F',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
};

export const radius = {
  xs: 4,
  sm: 6,
  md: 10,
  lg: 14,
  full: 9999,
};

export const typography = {
  size: {
    xs: 11,
    sm: 13,
    md: 15,
    lg: 17,
    xl: 20,
    xxl: 24,
    display: 28,
  },
  weight: {
    regular: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
  },
  micro: {
    fontSize: 11,
    fontFamily: 'System',
    lineHeight: 14,
  },
  caption: {
    fontSize: 13,
    fontFamily: 'System',
    lineHeight: 18,
  },
  body: {
    fontSize: 15,
    fontFamily: 'System',
    lineHeight: 22,
  },
  subheading: {
    fontSize: 18,
    fontFamily: 'System',
    lineHeight: 24,
  },
  heading: {
    fontSize: 22,
    fontFamily: 'System',
    lineHeight: 28,
  },
  hero: {
    fontSize: 28,
    fontFamily: 'System',
    lineHeight: 34,
  },
};
