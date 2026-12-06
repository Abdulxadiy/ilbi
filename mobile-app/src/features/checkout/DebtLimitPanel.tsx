import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../../components/ui/Button';
import { useTheme } from '../../theme/ThemeContext';
import { radius, spacing, typography } from '../../theme/tokens';
import type { SelectedCustomer } from '../cart/CartContext';
import { debtLimitState, formatUzs, refusalRows, type DebtLimitRefusal } from './debtLimit';

// The customer's credit limit under a credit (nasiya) checkout. The server checks it again.
export const DebtLimitLine: React.FC<{ customer: SelectedCustomer | null; total: number }> = ({ customer, total }) => {
  const { colors } = useTheme();
  const state = debtLimitState(customer, total);
  if (!state) return null;
  const over = state.over > 0;
  return (
    <View testID="checkout-debt-limit" accessibilityRole={over ? 'alert' : undefined}
      style={[styles.box, { borderColor: over ? colors.warning : colors.border, backgroundColor: over ? colors.warningSurface : colors.surface }]}>
      <Text style={[styles.text, { color: colors.text }]}>
        Nasiya limiti: {formatUzs(state.limit)} · Yana berish mumkin: {formatUzs(state.available)}
      </Text>
      {over ? (
        <Text style={[styles.text, { color: colors.text, fontWeight: typography.weight.bold }]}>
          Bu savdo bilan qarz {formatUzs(state.after)} bo‘ladi va limitdan {formatUzs(state.over)} oshadi.
        </Text>
      ) : null}
    </View>
  );
};

// After the server refused a credit sale past the limit: the figures, and for a user who may
// confirm it, the button that sends the sale again with the confirmation.
export const OverLimitPanel: React.FC<{
  refusal: DebtLimitRefusal; customerName?: string; loading: boolean; onConfirm: () => void; onDismiss: () => void;
}> = ({ refusal, customerName, loading, onConfirm, onDismiss }) => {
  const { colors } = useTheme();
  return (
    <View testID="checkout-over-limit" accessibilityRole="alert" style={[styles.box, { borderColor: colors.warning, backgroundColor: colors.warningSurface }]}>
      <Text style={[styles.title, { color: colors.text }]}>
        {refusal.canOverride ? 'Nasiya limitidan oshadi' : 'Nasiya limiti yetmaydi'}
      </Text>
      <Text style={[styles.text, { color: colors.text }]}>
        {refusal.canOverride
          ? `${customerName || 'Mijoz'} uchun bu nasiya limitdan oshadi. Baribir nasiyaga berasizmi? Tasdig‘ingiz audit jurnaliga yoziladi.`
          : `${customerName || 'Mijoz'} uchun bu nasiya limitdan oshadi. Limitdan oshirishni faqat qarz limitiga ruxsati bor xodim (masalan, do‘kon egasi) tasdiqlay oladi. Boshqa to‘lov turini tanlang yoki savatni kamaytiring.`}
      </Text>
      {refusalRows(refusal).map(([name, value], index, rows) => (
        <View key={name} style={styles.row}>
          <Text style={[styles.text, { color: colors.text }]}>{name}</Text>
          <Text style={[styles.text, { color: colors.text, fontWeight: index === rows.length - 1 ? typography.weight.bold : typography.weight.medium }]}>{value}</Text>
        </View>
      ))}
      <View style={styles.actions}>
        <Button title={refusal.canOverride ? 'Bekor qilish' : 'Tushunarli'} variant="secondary" onPress={onDismiss} disabled={loading} style={styles.action} />
        {refusal.canOverride ? <Button title="Baribir nasiyaga berish" onPress={onConfirm} loading={loading} style={styles.action} /> : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: 6, marginBottom: spacing.md },
  title: { fontSize: typography.size.md, fontWeight: typography.weight.bold },
  text: { fontSize: typography.size.sm, lineHeight: 20 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, flexWrap: 'wrap' },
  action: { flexGrow: 1 },
});
