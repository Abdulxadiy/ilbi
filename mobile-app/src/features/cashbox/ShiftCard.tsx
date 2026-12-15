import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronRight, Lock, LockOpen, Wallet } from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { usePermissions } from '../auth/usePermissions';
import type { ShiftStatus } from './model';
import { dollars, shiftAge, som } from './shiftView';
import { useCashTone } from './tone';

/** The till's shift on the home screen: its state, the cash it should hold, and one button to close or open it. */
export function ShiftCard({ shift }: { shift: ShiftStatus }) {
  const { colors } = useTheme(), tone = useCashTone(), navigation = useAppNavigation(), { can } = usePermissions();
  const usd = Number(shift.values.expected_cash_usd);
  const go = (action: 'open' | 'close' | '') => navigation.navigate('Cashbox', action ? { action, at: String(Date.now()) } : {});
  return <View testID="home-shift" style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}>
    <View style={styles.row}>
      <View style={[styles.icon, { backgroundColor: shift.open ? tone.inBg : tone.tint }]}>
        {shift.open ? <Wallet size={20} color={tone.inText} /> : <Lock size={20} color={colors.primaryAction} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: colors.text }]}>{shift.open ? 'Smena ochiq' : 'Smena yopiq'}</Text>
          {shift.open ? <View style={[styles.dot, { backgroundColor: tone.inText }]} /> : null}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Kassa" onPress={() => go('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.link}>
            <Text style={[styles.linkText, { color: colors.primaryAction }]}>Kassa</Text>
            <ChevronRight size={16} color={colors.primaryAction} />
          </TouchableOpacity>
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }} numberOfLines={1}>
          {shift.open ? 'Kassada: ' + som(shift.values.expected_cash_uzs) + (usd ? ' · ' + dollars(usd) : '') : 'Savdodan oldin smenani oching'}
        </Text>
        {shift.open && shift.startedAt ? <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>{shiftAge(shift.startedAt)}</Text> : null}
      </View>
    </View>
    {can('cashbox.manage_shift') ? <Button title={shift.open ? 'Smenani yopish' : 'Smenani ochish'} variant={shift.open ? 'secondary' : 'primary'}
      icon={shift.open ? <Lock size={16} color={colors.text} /> : <LockOpen size={16} color={colors.primaryActionText} />} onPress={() => go(shift.open ? 'close' : 'open')} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 12, marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontWeight: '700' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: 'auto' },
  linkText: { fontSize: 14, fontWeight: '600' },
});
