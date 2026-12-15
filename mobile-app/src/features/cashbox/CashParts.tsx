import type React from 'react';
import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, CircleAlert, CircleCheck, FileSpreadsheet, Info, TriangleAlert } from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { useTheme } from '../../theme/ThemeContext';
import { dayLabel, shiftDayKey, shopToday } from '../../domain/dateRange';
import { safeDisplayText } from '../../security/presentation';
import { failureDetails } from '../../api/errors';
import { useAuth } from '../auth/AuthContext';
import { formatAmount } from '../reports/model';
import { shareServerExcel } from '../reports/excelShare';
import type { ExcelFile } from '../reports/excelFile';
import { useCashTone } from './tone';

/** Money in and money out of the drawer: two big targets under the shift card. */
export function CashActions({ onIncome, onExpense }: { onIncome: (() => void) | null; onExpense: (() => void) | null }) {
  const tone = useCashTone();
  return <View style={styles.actions}>
    {onIncome ? <ActionTile label="Kirim" hint="Pul qo‘shish" a11y="Kassaga kirim" icon={<ArrowDownLeft size={20} color={tone.inText} />} bg={tone.inBg} onPress={onIncome} /> : null}
    {onExpense ? <ActionTile label="Xarajat" hint="Pul chiqarish" a11y="Kassadan xarajat" icon={<ArrowUpRight size={20} color={tone.outText} />} bg={tone.outBg} onPress={onExpense} /> : null}
  </View>;
}

function ActionTile({ label, hint, a11y, icon, bg, onPress }: { label: string; hint: string; a11y: string; icon: React.ReactNode; bg: string; onPress: () => void }) {
  const { colors } = useTheme();
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={a11y} activeOpacity={0.8} onPress={onPress} style={[styles.tile, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <View style={[styles.tileIcon, { backgroundColor: bg }]}>{icon}</View>
    <View style={{ flex: 1 }}>
      <Text style={[styles.tileLabel, { color: colors.text }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.tileHint, { color: colors.textSecondary }]} numberOfLines={2}>{hint}</Text>
    </View>
  </TouchableOpacity>;
}

/** A row that opens another screen: icon, title, one line of what is there, and a chevron. */
export function LinkRow({ title, hint, icon, onPress, disabled = false }: { title: string; hint: string; icon: React.ReactNode; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme(), tone = useCashTone();
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} activeOpacity={0.8} onPress={onPress}
    style={[styles.link, { backgroundColor: colors.surface, borderColor: colors.border, opacity: disabled ? 0.5 : 1 }]}>
    <View style={[styles.linkIcon, { backgroundColor: tone.tint }]}>{icon}</View>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={[styles.linkTitle, { color: colors.text }]}>{title}</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 13 }} numberOfLines={2}>{hint}</Text>
    </View>
    <ChevronRight size={18} color={colors.textMuted} />
  </TouchableOpacity>;
}

/** Two or three choices side by side in one rounded track; the chosen one is filled with the brand colour. */
export function Segmented<T extends string>({ value, options, onChange, role = 'tab', disabled = false }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; role?: 'tab' | 'radio'; disabled?: boolean }) {
  const { colors } = useTheme();
  return <View accessibilityRole={role === 'tab' ? 'tablist' : 'radiogroup'} style={[styles.track, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
    {options.map(option => {
      const on = option.value === value;
      return <TouchableOpacity key={option.value} accessibilityRole={role} accessibilityLabel={option.label} accessibilityState={role === 'tab' ? { selected: on, disabled } : { checked: on, disabled }}
        disabled={disabled} activeOpacity={0.85} onPress={() => onChange(option.value)} style={[styles.segment, on && { backgroundColor: colors.primaryAction }]}>
        <Text style={[styles.segmentText, { color: on ? colors.primaryActionText : colors.textSecondary, fontWeight: on ? '700' : '600' }]}>{option.label}</Text>
      </TouchableOpacity>;
    })}
  </View>;
}

export type CashEntry = { id: number; amount: string; currency: 'UZS' | 'USD'; date: string; source?: string; category?: string; note?: string; recorded_by_name?: string };

/** "Bugun", "Kecha" or the shop day: the cash book's own date, not the phone's. */
function entryDay(day: string) {
  const today = shopToday();
  return day === today ? 'Bugun' : day === shiftDayKey(today, -1) ? 'Kecha' : dayLabel(day) || day;
}

/** One cash entry: which way it went, what it was, when and who wrote it, and the signed sum. */
export function EntryRow({ entry, income }: { entry: CashEntry; income: boolean }) {
  const { colors } = useTheme(), tone = useCashTone();
  const ink = income ? tone.inText : tone.outText, unit = entry.currency === 'USD' ? '$' : 'so‘m';
  const sum = (income ? '+' : '−') + formatAmount(entry.amount);
  const title = entry.source || entry.category || (income ? 'Kirim' : 'Xarajat');
  return <View style={[styles.entry, { backgroundColor: colors.surface, borderColor: colors.border }]} accessible accessibilityLabel={`${title}: ${sum} ${unit}, ${entryDay(entry.date)}, ${entry.recorded_by_name || '—'}${entry.note ? '. ' + entry.note : ''}`}>
    <View style={[styles.entryIcon, { backgroundColor: income ? tone.inBg : tone.outBg }]}>
      {income ? <ArrowDownLeft size={18} color={ink} /> : <ArrowUpRight size={18} color={ink} />}
    </View>
    <View style={{ flex: 1, gap: 3 }}>
      <Text style={[styles.entryTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 12.5 }} numberOfLines={1}>{entryDay(entry.date)} · {entry.recorded_by_name || '—'}</Text>
      {entry.note ? <Text style={{ color: colors.textMuted, fontSize: 12.5 }} numberOfLines={2}>{entry.note}</Text> : null}
    </View>
    {/* The unit under the number keeps the sum narrow, so the name beside it stays readable. */}
    <View style={styles.entryAmount}>
      <Text style={[styles.entrySum, { color: ink }]} numberOfLines={1}>{sum}</Text>
      <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>{unit}</Text>
    </View>
  </View>;
}

/** An empty list says what is missing and, while the shift is open, how to add it. */
export function EmptyEntries({ income, hint }: { income: boolean; hint: string }) {
  const { colors } = useTheme(), tone = useCashTone();
  return <View style={styles.empty}>
    <View style={[styles.emptyIcon, { backgroundColor: income ? tone.inBg : tone.outBg }]}>
      {income ? <ArrowDownLeft size={22} color={tone.inText} /> : <ArrowUpRight size={22} color={tone.outText} />}
    </View>
    <Text style={[styles.emptyTitle, { color: colors.text }]}>{income ? 'Bu davrda kirim yo‘q' : 'Bu davrda xarajat yo‘q'}</Text>
    {hint ? <Text style={{ color: colors.textSecondary, textAlign: 'center', lineHeight: 20 }}>{hint}</Text> : null}
  </View>;
}

/** A line about what just happened: done (green), failed or short (red), worth a look (amber) or for information. */
export function Banner({ kind = 'success', text, action }: { kind?: 'success' | 'error' | 'warning' | 'info'; text: string; action?: { title: string; onPress: () => void } }) {
  const { colors } = useTheme(), tone = useCashTone();
  const look = kind === 'success' ? { bg: tone.inBg, ink: tone.inText, Icon: CircleCheck } : kind === 'error' ? { bg: tone.outBg, ink: tone.outText, Icon: CircleAlert }
    : kind === 'warning' ? { bg: tone.warnBg, ink: tone.warnText, Icon: TriangleAlert } : { bg: tone.tint, ink: colors.primaryAction, Icon: Info };
  return <View style={[styles.banner, { backgroundColor: look.bg }]} accessibilityRole={kind === 'error' ? 'alert' : undefined} accessibilityLiveRegion="polite">
    <look.Icon size={18} color={look.ink} />
    <Text style={[styles.bannerText, { color: colors.text }]}>{kind === 'error' ? safeDisplayText(text) : text}</Text>
    {action ? <TouchableOpacity accessibilityRole="button" onPress={action.onPress} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
      <Text style={[styles.bannerAction, { color: look.ink }]}>{action.title}</Text>
    </TouchableOpacity> : null}
  </View>;
}

/** The server's Excel file of what the list shows; its message belongs to that file. */
export function useExcelShare(file: ExcelFile) {
  const { user, activeTenant } = useAuth();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  // Other days or another tab make another file: the last file's message goes with it.
  const [shownFor, setShownFor] = useState(file.path);
  if (shownFor !== file.path) { setShownFor(file.path); setMessage(''); setError(''); }
  const share = async () => {
    if (!user || !activeTenant || busy) return;
    setBusy(true); setMessage(''); setError('');
    try { setMessage(await shareServerExcel(user.id, activeTenant.id, file)); }
    catch (failure) { setError(failureDetails(failure).message || 'Excel faylini ulashib bo‘lmadi.'); }
    finally { setBusy(false); }
  };
  return { busy, message, error, share };
}

export function ExcelChip({ label, busy, onPress, testID }: { label: string; busy: boolean; onPress: () => void; testID?: string }) {
  const { colors } = useTheme();
  return <Button testID={testID} title="Excel" accessibilityLabel={label} size="sm" variant="secondary" loading={busy} onPress={onPress} icon={<FileSpreadsheet size={16} color={colors.text} />} />;
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: 12 },
  tile: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 18, padding: 12, minHeight: 68 },
  tileIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 16, fontWeight: '700' },
  tileHint: { fontSize: 12, marginTop: 1 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 18, padding: 14 },
  linkIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  linkTitle: { fontSize: 15.5, fontWeight: '700' },
  track: { flexDirection: 'row', borderWidth: 1, borderRadius: 14, padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  segmentText: { fontSize: 14.5 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12 },
  entryIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  entryTitle: { fontSize: 15, fontWeight: '700' },
  entryAmount: { alignItems: 'flex-end', maxWidth: '45%' },
  entrySum: { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 28, paddingHorizontal: 24 },
  emptyIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  bannerText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  bannerAction: { fontSize: 14, fontWeight: '700' },
});
