import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ShieldCheck, UserRound } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { safeDisplayText } from '../../security/presentation';

/** The returning person: a round initial, "Salom, …!" and one line about the account. */
export function AccountGreeting({ name, detail }: { name: string; detail?: string }) {
  const { colors, isDark } = useTheme();
  const shown = safeDisplayText(name.trim(), '');
  const initial = shown.charAt(0).toUpperCase();
  const avatarColor = isDark ? '#E3D3FF' : '#5A189A';
  return (
    <View style={styles.wrap}>
      <View style={styles.avatarBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.avatar, { backgroundColor: isDark ? '#2E2142' : '#EADCFD' }]}>
          {initial ? <Text style={[styles.initial, { color: avatarColor }]}>{initial}</Text> : <UserRound size={38} color={avatarColor} />}
        </View>
        <View style={[styles.badge, { backgroundColor: colors.surface, borderColor: colors.background }]}>
          <ShieldCheck size={16} strokeWidth={2.2} color={colors.primaryAction} />
        </View>
      </View>
      <Text accessibilityRole="header" numberOfLines={2} style={[styles.greeting, { color: colors.text }]}>
        {shown ? `Salom, ${shown}!` : 'Xush kelibsiz!'}
      </Text>
      {detail ? <Text numberOfLines={2} style={[styles.detail, { color: colors.textSecondary }]}>{safeDisplayText(detail, '')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  avatarBox: { width: 88, height: 88 },
  avatar: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center' },
  initial: { fontSize: 34, lineHeight: 40, fontWeight: '800' },
  badge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  greeting: { marginTop: 16, fontSize: 26, lineHeight: 32, fontWeight: '800', letterSpacing: -0.4, textAlign: 'center' },
  detail: { marginTop: 4, fontSize: 15, lineHeight: 22, textAlign: 'center' },
});
