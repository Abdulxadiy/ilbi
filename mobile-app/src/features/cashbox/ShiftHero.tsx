import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Lock, LockOpen, Wallet } from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { useTheme } from '../../theme/ThemeContext';
import { formatAmount } from '../reports/model';
import type { ShiftStatus } from './model';
import { dollars, shiftAge, som } from './shiftView';
import { HERO_DARK, HERO_LIGHT, useCashTone } from './tone';

type Props = {
  shift: ShiftStatus;
  /** Opens the close or open form; null without the right or on a server that cannot take it. */
  onAction: (() => void) | null;
  /** While the shift is being read again its button waits. */
  waiting?: boolean;
  now?: number;
};

/** The shift at a glance: open with the cash the drawer should hold, or closed with what was left in it. */
export function ShiftHero(props: Props) {
  return props.shift.open ? <OpenHero {...props} /> : <ClosedHero {...props} />;
}

function OpenHero({ shift, onAction, waiting = false, now }: Props) {
  const { isDark } = useTheme();
  const hero = isDark ? HERO_DARK : HERO_LIGHT, values = shift.values;
  const usd = Number(values.expected_cash_usd), age = shiftAge(shift.startedAt, now);
  const stats: [string, string][] = [['Naqd savdo', values.total_sale_cash_uzs], ['Karta', values.total_sale_card_uzs], ['Nasiya', values.total_sale_debt_uzs]];
  return <View testID="shift-hero" style={[styles.hero, { backgroundColor: hero }]}>
    <View pointerEvents="none" style={[styles.glow, styles.glowTop]} />
    <View pointerEvents="none" style={[styles.glow, styles.glowBottom]} />
    <View style={styles.heroTop}>
      <View style={styles.livePill}><View style={styles.liveDot} /><Text style={styles.livePillText}>Smena ochiq</Text></View>
      <Text style={styles.shiftNumber}>№ {shift.id}</Text>
    </View>
    {age ? <Text style={styles.since}>{age}</Text> : null}
    <Text style={styles.heroLabel}>Kassada bo‘lishi kerak</Text>
    <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={'Kassada bo‘lishi kerak: ' + som(values.expected_cash_uzs) + (usd ? ' va ' + dollars(usd) : '')}>
      {formatAmount(values.expected_cash_uzs)}<Text style={styles.heroUnit}> so‘m</Text>
    </Text>
    {usd ? <Text style={styles.heroUsd}>va {dollars(usd)}</Text> : null}
    <View style={styles.stats}>
      {stats.map(([label, value], index) => <View key={label} style={[styles.stat, index > 0 && styles.statDivider]}>
        <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
        <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{formatAmount(value)}</Text>
      </View>)}
    </View>
    {onAction ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Smenani yopish" accessibilityState={{ disabled: waiting }} disabled={waiting} activeOpacity={0.85} onPress={onAction} style={[styles.heroButton, waiting && { opacity: 0.6 }]}>
      <Lock size={18} color={hero} />
      <Text style={[styles.heroButtonText, { color: hero }]}>Smenani yopish</Text>
    </TouchableOpacity> : null}
  </View>;
}

function ClosedHero({ shift, onAction, waiting = false }: Props) {
  const { colors } = useTheme(), tone = useCashTone(), values = shift.values;
  const leftUsd = Number(values.suggested_opening_cash_usd);
  return <View testID="shift-hero" style={[styles.closed, { backgroundColor: tone.tint, borderColor: tone.edge }]}>
    <View style={styles.closedRow}>
      <View style={[styles.closedIcon, { backgroundColor: colors.surface, borderColor: tone.edge }]}><Lock size={22} color={colors.primaryAction} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[styles.closedTitle, { color: colors.text }]}>Smena yopiq</Text>
        <Text style={{ color: colors.textSecondary, lineHeight: 20 }}>{shift.lastReportId ? 'Savdoni boshlashdan oldin smenani oching.' : 'Birinchi smenani oching: kassadagi naqd pulni kiriting.'}</Text>
      </View>
    </View>
    {shift.lastReportId ? <View style={[styles.carry, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={[styles.carryIcon, { backgroundColor: tone.tint }]}><Wallet size={18} color={colors.primaryAction} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.carryLabel, { color: colors.textSecondary }]}>Kassada qolgan naqd</Text>
        <Text style={[styles.carryValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{som(values.suggested_opening_cash_uzs)}{leftUsd ? ' · ' + dollars(leftUsd) : ''}</Text>
        <Text style={[styles.carryLabel, { color: colors.textMuted }]}>Oxirgi smena yopilganda sanalgan</Text>
      </View>
    </View> : null}
    {onAction ? <Button title="Smenani ochish" size="lg" disabled={waiting} icon={<LockOpen size={18} color={waiting ? colors.textMuted : colors.primaryActionText} />} onPress={onAction} /> : null}
  </View>;
}

const white = (alpha: number) => `rgba(255, 255, 255, ${alpha})`;
const styles = StyleSheet.create({
  hero: { borderRadius: 22, padding: 18, overflow: 'hidden', shadowColor: '#5A189A', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.25, shadowRadius: 18, elevation: 6 },
  glow: { position: 'absolute', borderRadius: 999, backgroundColor: white(0.07) },
  glowTop: { width: 220, height: 220, top: -110, right: -70 },
  glowBottom: { width: 140, height: 140, bottom: -80, left: -40, backgroundColor: white(0.05) },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, backgroundColor: white(0.18) },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4ADE80', borderWidth: 2, borderColor: 'rgba(74, 222, 128, 0.35)' },
  livePillText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  shiftNumber: { color: white(0.78), fontSize: 13, fontWeight: '600' },
  since: { color: white(0.8), fontSize: 13, fontWeight: '500', marginTop: 10 },
  heroLabel: { color: white(0.86), fontSize: 13, fontWeight: '600', marginTop: 16 },
  heroValue: { color: '#FFFFFF', fontSize: 34, fontWeight: '800', letterSpacing: -0.5, marginTop: 2 },
  heroUnit: { color: white(0.86), fontSize: 16, fontWeight: '600', letterSpacing: 0 },
  heroUsd: { color: white(0.92), fontSize: 17, fontWeight: '700', marginTop: 2 },
  stats: { flexDirection: 'row', marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: white(0.18) },
  // Columns as wide as their numbers: a long cash total keeps its digits on a narrow phone.
  stat: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', paddingRight: 8 },
  statDivider: { paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: white(0.18) },
  statLabel: { color: white(0.72), fontSize: 12, fontWeight: '500' },
  statValue: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', marginTop: 3 },
  heroButton: { marginTop: 18, minHeight: 50, borderRadius: 14, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  heroButtonText: { fontSize: 16, fontWeight: '700' },
  closed: { borderWidth: 1, borderRadius: 22, padding: 18, gap: 16 },
  closedRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  closedIcon: { width: 52, height: 52, borderRadius: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  closedTitle: { fontSize: 19, fontWeight: '800' },
  carry: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 14 },
  carryIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  carryLabel: { fontSize: 12, fontWeight: '500' },
  carryValue: { fontSize: 18, fontWeight: '800', marginVertical: 2 },
});
