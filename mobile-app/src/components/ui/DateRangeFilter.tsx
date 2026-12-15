import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import {
  ALL_TIME, RANGE_PRESETS, WEEKDAYS_SHORT, choiceOf, dayLabel, monthOf, monthTitle, monthWeeks, pickDay, presetRange, rangeDays,
  rangeLabel, rangeProblem, shiftMonth, shopToday, type DayRange, type RangeChoice,
} from '../../domain/dateRange';

type Props = {
  /** The days in force and the choice they came from (a preset rolls over with the days). */
  value: DayRange;
  choice: RangeChoice;
  onChange: (range: DayRange, choice: RangeChoice) => void;
  label?: string;
  /** "Barcha vaqt": a list without a date limit. Reports always need days. */
  allowAll?: boolean;
  /** The longest range the server accepts (reports: 366 days). */
  maxDays?: number;
  allowFuture?: boolean;
  /** The shop's today; tests pass a fixed one. */
  today?: string;
  testID?: string;
  /** One scrolling row instead of a heading, a field and the presets: the calendar is its first chip. */
  compact?: boolean;
};

/** The phone's date filter: one tap on a ready period, or any days from the calendar. Same rules as the web's. */
export function DateRangeFilter({ value, choice, onChange, label = 'Davr', allowAll = false, maxDays = 0, allowFuture = false, today: fixedToday, testID, compact = false }: Props) {
  const { colors, isDark } = useTheme();
  const [today] = useState(() => fixedToday || shopToday());
  const [calendarOpen, setCalendarOpen] = useState(false);
  const chips: { value: RangeChoice; label: string }[] = [...(allowAll ? [{ value: 'all' as const, label: ALL_TIME }] : []), ...RANGE_PRESETS];
  const complete = Boolean(value.dateFrom && value.dateTo);
  const summary = complete ? rangeLabel(value) + ' · ' + rangeDays(value) + ' kun' : rangeLabel(value);
  // The compact row marks its choice with the brand colour, softly, beside the screen's own buttons.
  const tint = isDark ? 'rgba(194, 155, 255, 0.16)' : 'rgba(142, 59, 235, 0.10)';
  const chipStyle = (selected: boolean) => [styles.chip, compact ? styles.compactChip : null, compact
    ? { backgroundColor: selected ? tint : colors.surface, borderColor: selected ? colors.primaryAction : colors.border }
    : { backgroundColor: selected ? colors.text : colors.surface, borderColor: selected ? colors.text : colors.border }];
  const chipText = (selected: boolean) => ({ color: compact ? selected ? colors.primaryAction : colors.text : selected ? colors.surface : colors.text, fontWeight: (compact && selected ? '700' : '600') as '600' | '700' });
  const custom = choice === 'custom';
  const presetChips = chips.map(chip => <TouchableOpacity key={chip.value} accessibilityRole="radio" accessibilityLabel={label + ': ' + chip.label} accessibilityState={{ checked: choice === chip.value }}
    onPress={() => onChange(chip.value === 'all' ? { dateFrom: '', dateTo: '' } : presetRange(chip.value as Exclude<RangeChoice, 'all' | 'custom'>, today), chip.value)}
    style={chipStyle(choice === chip.value)}>
    <Text style={chipText(choice === chip.value)}>{chip.label}</Text>
  </TouchableOpacity>);
  const calendar = calendarOpen && <CalendarSheet initial={value} today={today} maxDays={maxDays} allowFuture={allowFuture} onClose={() => setCalendarOpen(false)}
    onApply={range => { setCalendarOpen(false); onChange(range, choiceOf(range, today)); }} />;
  if (compact) return <View testID={testID}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={label + ': kalendardan tanlash'} accessibilityValue={{ text: summary }} accessibilityState={{ selected: custom }}
        onPress={() => setCalendarOpen(true)} testID={testID ? testID + '-calendar' : undefined} style={[chipStyle(custom), styles.calendarChip]}>
        <CalendarDays size={16} color={custom ? colors.primaryAction : colors.text} />
        {custom ? <Text style={chipText(true)} numberOfLines={1}>{rangeLabel(value)}</Text> : null}
      </TouchableOpacity>
      {presetChips}
    </ScrollView>
    {calendar}
  </View>;
  return <View style={styles.root} testID={testID}>
    <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
    {/* The days in force, and the way to any other days. */}
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label + ': kalendardan tanlash'} accessibilityValue={{ text: summary }} accessibilityState={{ selected: custom }}
      onPress={() => setCalendarOpen(true)} testID={testID ? testID + '-calendar' : undefined}
      style={[styles.field, { backgroundColor: colors.surface, borderColor: custom ? colors.text : colors.border, borderWidth: custom ? 2 : 1 }]}>
      <CalendarDays size={18} color={colors.text} />
      <Text style={[styles.summary, { color: colors.text }]} numberOfLines={1}>{summary}</Text>
      <ChevronDown size={18} color={colors.textSecondary} />
    </TouchableOpacity>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
      {presetChips}
    </ScrollView>
    {calendar}
  </View>;
}

/** A month at a time: the first tap starts the days, the second ends them. */
function CalendarSheet({ initial, today, maxDays, allowFuture, onClose, onApply }: { initial: DayRange; today: string; maxDays: number; allowFuture: boolean; onClose: () => void; onApply: (range: DayRange) => void }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<DayRange>(initial.dateFrom && initial.dateTo ? initial : { dateFrom: '', dateTo: '' });
  const lastMonth = allowFuture ? '' : monthOf(today);
  const [month, setMonth] = useState(() => monthOf(initial.dateTo || initial.dateFrom || today));
  const go = (count: number) => setMonth(current => {
    const next = shiftMonth(current, count);
    return lastMonth && next > lastMonth ? lastMonth : next;
  });
  const complete = Boolean(draft.dateFrom && draft.dateTo);
  const problem = complete ? rangeProblem(draft, { maxDays }) : '';
  const hint = !draft.dateFrom ? 'Boshlanish kunini bosing.'
    : !draft.dateTo ? dayLabel(draft.dateFrom) + ' dan. Endi tugash kunini bosing (bir kun uchun shu kunni yana bosing).'
      : rangeLabel(draft) + ' · ' + rangeDays(draft) + ' kun';
  const atEnd = Boolean(lastMonth) && month >= lastMonth;
  const nav = (accessibilityLabel: string, count: number, icon: React.ReactNode, disabled = false) => <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled }} disabled={disabled} onPress={() => go(count)} style={[styles.nav, { borderColor: colors.border, opacity: disabled ? 0.35 : 1 }]}>{icon}</TouchableOpacity>;
  return <BottomSheet visible title="Sanalarni tanlang" scrollable onClose={onClose}>
    <View style={styles.sheet} testID="date-range-calendar">
      <View style={styles.monthBar}>
        {nav('Oldingi yil', -12, <ChevronsLeft size={18} color={colors.text} />)}
        {nav('Oldingi oy', -1, <ChevronLeft size={18} color={colors.text} />)}
        <Text style={[styles.month, { color: colors.text }]} accessibilityRole="header">{monthTitle(month)}</Text>
        {nav('Keyingi oy', 1, <ChevronRight size={18} color={colors.text} />, atEnd)}
        {nav('Keyingi yil', 12, <ChevronsRight size={18} color={colors.text} />, atEnd)}
      </View>
      <View style={styles.week}>{WEEKDAYS_SHORT.map(name => <Text key={name} style={[styles.weekday, { color: colors.textSecondary }]}>{name}</Text>)}</View>
      {monthWeeks(month).map((week, row) => <View key={month + row} style={styles.week}>
        {week.map((day, column) => {
          if (!day) return <View key={column} style={styles.cell} />;
          const disabled = !allowFuture && day > today;
          const edge = day === draft.dateFrom || day === draft.dateTo;
          const inside = complete && day > draft.dateFrom && day < draft.dateTo;
          return <TouchableOpacity key={day} accessibilityRole="button" accessibilityLabel={dayLabel(day)} accessibilityState={{ selected: edge || inside, disabled }} disabled={disabled}
            onPress={() => setDraft(current => pickDay(current, day))}
            style={[styles.cell, styles.day, edge ? { backgroundColor: colors.text } : inside ? { backgroundColor: colors.surfaceSecondary } : null,
              day === today && !edge ? { borderWidth: 1, borderColor: colors.text } : null]}>
            <Text style={{ color: edge ? colors.surface : disabled ? colors.textMuted : colors.text, fontWeight: edge || day === today ? '700' : '400' }}>{Number(day.slice(8, 10))}</Text>
          </TouchableOpacity>;
        })}
      </View>)}
      <Text style={{ color: colors.textSecondary }} accessibilityLiveRegion="polite" testID="date-range-hint">{hint}</Text>
      {problem ? <Text style={{ color: colors.danger }} accessibilityRole="alert">{problem}</Text> : null}
      <View style={styles.actions}>
        <View style={styles.action}><Button title="Bekor qilish" variant="secondary" onPress={onClose} /></View>
        <View style={styles.action}><Button title="Qo‘llash" accessibilityLabel="Tanlangan kunlarni qo‘llash" disabled={!complete || Boolean(problem)} onPress={() => onApply(draft)} /></View>
      </View>
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  label: { fontSize: 15, fontWeight: '700' },
  field: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 12 },
  summary: { flex: 1, fontSize: 15, fontWeight: '600' },
  chips: { gap: 8, paddingRight: 4 },
  chip: { minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderRadius: 12 },
  compactChip: { minHeight: 36, paddingHorizontal: 13, borderRadius: 999 },
  calendarChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11 },
  sheet: { gap: 10 },
  monthBar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  month: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  nav: { width: 40, height: 40, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row', gap: 4 },
  weekday: { flex: 1, textAlign: 'center', fontWeight: '600', fontSize: 12 },
  cell: { flex: 1, height: 42 },
  day: { alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  action: { flex: 1 },
});
