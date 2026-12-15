import { StyleSheet, Text, View } from 'react-native';
import { Wallet } from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { usePermissions } from '../auth/usePermissions';
import { formatAmount } from '../reports/model';
import type { ShiftStatus } from './model';

/** The till's shift on the home screen: its state, the cash it should hold, and one button to close or open it. */
export function ShiftCard({ shift }: { shift: ShiftStatus }) {
  const { colors } = useTheme(), navigation = useAppNavigation(), { can } = usePermissions();
  const usd = Number(shift.values.expected_cash_usd);
  const go = (action: 'open' | 'close' | '') => navigation.navigate('Cashbox', action ? { action, at: String(Date.now()) } : {});
  return <View testID="home-shift" style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}>
    <View style={styles.row}>
      <Wallet size={20} color={shift.open ? colors.success : colors.textSecondary} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: colors.text }]}>{shift.open ? 'Smena ochiq' : 'Smena yopiq'}</Text>
        {shift.open ? <Text style={{ color: colors.textSecondary }}>Kassada: {formatAmount(shift.values.expected_cash_uzs)} so‘m{usd ? ` va ${formatAmount(usd)} $` : ''}</Text> : null}
      </View>
    </View>
    <View style={styles.row}>
      {can('cashbox.manage_shift') ? <View style={{ flex: 1 }}><Button title={shift.open ? 'Smenani yopish' : 'Smenani ochish'} size="sm" variant={shift.open ? 'secondary' : 'primary'} onPress={() => go(shift.open ? 'close' : 'open')} /></View> : null}
      <View style={{ flex: 1 }}><Button title="Kassa" size="sm" variant="secondary" onPress={() => go('')} /></View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 12, marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 16, fontWeight: '700' },
});
