import { StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { radius } from '../../theme/tokens';

/** The app's checkbox square, as on the login screen: brand-filled with a tick when on, or with `mark` in place of the tick. */
export function CheckMark({ checked, mark }: { checked: boolean; mark?: string }) {
  const { colors } = useTheme();
  return <View style={[styles.box, checked ? { backgroundColor: colors.primaryAction, borderColor: colors.primaryAction } : { borderColor: colors.textMuted }]}>
    {checked ? mark ? <Text style={[styles.mark, { color: colors.primaryActionText }]}>{mark}</Text> : <Check size={14} strokeWidth={3} color={colors.primaryActionText} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  box: { width: 20, height: 20, borderRadius: radius.xs, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  mark: { fontSize: 13, lineHeight: 16, fontWeight: '800' },
});
