import type React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, BadgePercent, Ban, Banknote, CreditCard, Gift, HandCoins, NotebookPen, Sparkles, Undo2, Wallet } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { CASH_LINES, OTHER_LINES, dollars, ledgerLines, signed, som, type LedgerLine } from './shiftView';
import { useCashTone } from './tone';

type Icon = React.ComponentType<{ size?: number; color?: string }>;
const icons: Record<string, Icon> = {
  opening_cash: Wallet, total_sale_cash: Banknote, collected_debt_cash: HandCoins, total_extra_income: ArrowDownLeft,
  refund_cash: Undo2, total_expenses: ArrowUpRight, total_sale_card: CreditCard, refund_card: Undo2,
  total_sale_debt: NotebookPen, voided_debt: Ban, discount: BadgePercent, promotion: Gift, bonus: Sparkles,
};

/** Where the expected cash comes from, line by line, and the shift's money that stays out of the drawer. */
export function ShiftLedger({ values }: { values: Record<string, string> }) {
  const { colors } = useTheme(), tone = useCashTone();
  const cash = ledgerLines(values, CASH_LINES, ['opening_cash']), other = ledgerLines(values, OTHER_LINES);
  const usd = Number(values.expected_cash_usd);
  return <View testID="shift-ledger" style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <View style={styles.head}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">Smena hisobi</Text>
      <Text style={[styles.unit, { color: colors.textMuted }]}>so‘mda</Text>
    </View>
    <Text style={[styles.overline, { color: colors.textMuted }]}>NAQD PUL</Text>
    {cash.map(line => <Line key={line.field} line={line} />)}
    <View style={[styles.total, { backgroundColor: tone.tint }]} accessible accessibilityLabel={'Kutilgan naqd, kassada bo‘lishi kerak: ' + som(values.expected_cash_uzs) + (usd ? ', ' + dollars(usd) : '')}>
      <Text style={[styles.totalLabel, { color: colors.text }]}>= Kutilgan naqd</Text>
      <View style={styles.totalAmounts}>
        <Text style={[styles.totalValue, { color: colors.primaryAction }]} numberOfLines={1}>{som(values.expected_cash_uzs)}</Text>
        {usd ? <Text style={[styles.totalUsd, { color: colors.primaryAction }]}>{dollars(usd)}</Text> : null}
      </View>
    </View>
    {other.length ? <>
      <Text style={[styles.overline, styles.overlineGap, { color: colors.textMuted }]}>KASSAGA TUSHMAYDI</Text>
      {other.map(line => <Line key={line.field} line={line} />)}
    </> : null}
  </View>;
}

function Line({ line }: { line: LedgerLine }) {
  const { colors } = useTheme(), tone = useCashTone();
  const Glyph = icons[line.field] || Wallet, usd = Number(line.usd);
  const ink = line.sign > 0 ? tone.inText : line.sign < 0 ? tone.outText : colors.primaryAction;
  const bg = line.sign > 0 ? tone.inBg : line.sign < 0 ? tone.outBg : tone.tint;
  // Dollars alone take the main place; beside so‘m they go under it.
  const uzs = Number(line.uzs) || !usd ? signed(line.uzs, line.sign) : '', usdText = usd ? signed(usd, line.sign) + ' $' : '';
  return <View style={styles.line} accessible accessibilityLabel={line.label + ': ' + [uzs && uzs + ' so‘m', usdText].filter(Boolean).join(', ')}>
    <View style={[styles.icon, { backgroundColor: bg }]}><Glyph size={16} color={ink} /></View>
    <Text style={[styles.label, { color: colors.text }]} numberOfLines={2}>{line.label}</Text>
    <View style={styles.amounts}>
      {uzs ? <Text style={[styles.value, { color: line.sign ? ink : colors.text }]} numberOfLines={1}>{uzs}</Text> : null}
      {usdText ? <Text style={[uzs ? styles.usd : styles.value, { color: line.sign ? ink : uzs ? colors.textSecondary : colors.text }]} numberOfLines={1}>{usdText}</Text> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 4 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 },
  title: { fontSize: 17, fontWeight: '700' },
  unit: { fontSize: 12, fontWeight: '500' },
  overline: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 2 },
  overlineGap: { marginTop: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 42, paddingVertical: 4 },
  icon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, fontSize: 14.5, fontWeight: '500' },
  amounts: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '55%' },
  value: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  usd: { fontSize: 12.5, fontWeight: '600', marginTop: 1, fontVariant: ['tabular-nums'] },
  // On a narrow phone the sum wraps under its label instead of being cut.
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 2, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, marginTop: 8 },
  totalLabel: { fontSize: 14.5, fontWeight: '700' },
  totalAmounts: { alignItems: 'flex-end', marginLeft: 'auto' },
  totalValue: { fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  totalUsd: { fontSize: 14, fontWeight: '700', marginTop: 1 },
});
