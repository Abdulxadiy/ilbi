import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { IlbiMark } from '../../components/brand/IlbiMark';
import { useTheme } from '../../theme/ThemeContext';

/** The sign-in header's deep amethyst, a shade darker at night. */
export const brandHeaderColors = (isDark: boolean) => (isDark
  ? { background: '#24103F', ring: '#30185A', blob: '#2C1450', title: '#F7F2FF', text: '#DCCEF5' }
  : { background: '#3F1677', ring: '#4B1D88', blob: '#461A82', title: '#FFFFFF', text: '#E6DAFB' });

/**
 * The sign-in screen's brand header: the ILBI mark on a white tile and one line
 * about the product. Compact for the Telegram and code steps, so their form stays in reach.
 */
export function LoginBrandHeader({ compact = false }: { compact?: boolean }) {
  const { isDark } = useTheme();
  const palette = brandHeaderColors(isDark);
  return (
    <View style={[styles.header, compact ? styles.compact : null, { backgroundColor: palette.background }]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width="100%" height="100%" viewBox="0 0 390 320" preserveAspectRatio="xMaxYMin slice">
          <Circle cx={360} cy={8} r={118} fill="none" stroke={palette.ring} strokeWidth={34} />
          <Circle cx={360} cy={8} r={58} fill="none" stroke={palette.ring} strokeWidth={2} />
          <Circle cx={-10} cy={340} r={96} fill={palette.blob} />
        </Svg>
      </View>
      <View style={[styles.tile, compact ? styles.compactTile : null]} accessibilityLabel="ILBI" accessibilityRole="image">
        <IlbiMark size={compact ? 32 : 40} monochromeColor="#141820" />
      </View>
      {compact ? (
        <Text style={[styles.compactTitle, { color: palette.title }]}>Xavfsiz kirish</Text>
      ) : (
        <View style={styles.copy}>
          <Text style={[styles.title, { color: palette.title }]}>Do‘kon, ombor va savdo{' '}— bitta ilovada</Text>
          <Text style={[styles.subtitle, { color: palette.text }]}>Hisobingizga kiring va ishni davom ettiring</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    overflow: 'hidden',
    paddingHorizontal: 24,
    paddingTop: 36,
    // The sheet below overlaps the last 28 points.
    paddingBottom: 56,
  },
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingTop: 20,
    paddingBottom: 48,
  },
  tile: {
    width: 64,
    height: 64,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 10px 24px rgba(20, 8, 40, 0.35)',
  },
  compactTile: { width: 48, height: 48, borderRadius: 14 },
  copy: { maxWidth: 520 },
  title: { marginTop: 20, fontSize: 26, lineHeight: 32, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { marginTop: 8, fontSize: 15, lineHeight: 22 },
  compactTitle: { flexShrink: 1, fontSize: 20, lineHeight: 26, fontWeight: '800' },
});
