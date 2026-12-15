import { StyleSheet, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { radius } from '../../theme/tokens';

/** The app's checkbox square, as on the login screen: brand-filled with a tick when on. */
export function CheckMark({ checked }: { checked: boolean }) {
  const { colors } = useTheme();
  return <View style={[styles.box, checked ? { backgroundColor: colors.primaryAction, borderColor: colors.primaryAction } : { borderColor: colors.textMuted }]}>
    {checked ? <Check size={14} strokeWidth={3} color={colors.primaryActionText} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  box: { width: 20, height: 20, borderRadius: radius.xs, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
