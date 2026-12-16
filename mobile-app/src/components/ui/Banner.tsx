import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react-native';
import { safeDisplayText } from '../../security/presentation';
import { useTheme } from '../../theme/ThemeContext';
import { useTone } from '../../theme/tone';

export type BannerKind = 'success' | 'error' | 'warning' | 'info';

/** A line about what just happened: done (green), failed or short (red), worth a look (amber) or for information. */
export function Banner({ kind = 'success', text, action }: { kind?: BannerKind; text: string; action?: { title: string; onPress: () => void } }) {
  const { colors } = useTheme(), tone = useTone();
  const look = kind === 'success' ? { bg: tone.inBg, ink: tone.inText, Icon: CircleCheck } : kind === 'error' ? { bg: tone.outBg, ink: tone.outText, Icon: CircleAlert }
    : kind === 'warning' ? { bg: tone.warnBg, ink: tone.warnText, Icon: TriangleAlert } : { bg: tone.tint, ink: colors.primaryAction, Icon: Info };
  return <View style={[styles.banner, { backgroundColor: look.bg }]} accessibilityRole={kind === 'error' ? 'alert' : undefined} accessibilityLiveRegion="polite">
    <look.Icon size={18} color={look.ink} />
    <Text style={[styles.text, { color: colors.text }]}>{kind === 'error' ? safeDisplayText(text) : text}</Text>
    {action ? <TouchableOpacity accessibilityRole="button" onPress={action.onPress} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
      <Text style={[styles.action, { color: look.ink }]}>{action.title}</Text>
    </TouchableOpacity> : null}
  </View>;
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  text: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  action: { fontSize: 14, fontWeight: '700' },
});
