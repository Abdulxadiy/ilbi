import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { ListState } from '../../components/ui/ListState';
import { Notice } from '../../components/ui/Page';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { failureDetails } from '../../api/errors';
import { formatAmount } from './model';
import { DAILY_LINES, DAILY_PERIODS, activeDailyRows, dailyDayLabel, dailyRange, dailySummaryPath, parseDailySummary, shopToday,
  type DailyCurrency, type DailyFigures, type DailyPeriod } from './dailySummary';
import { shareDailySummary } from './dailySummaryFile';

const amount = (figures: DailyFigures, key: (typeof DAILY_LINES)[number]['key'], currency: DailyCurrency) =>
  key === 'receipts' ? figures.receipts + ' ta' : formatAmount(figures[key]) + ' ' + currency;

/** Day-by-day summary (F-27): the period's totals, then each day that had anything, with its Excel file. */
export function DailySummarySection() {
  const { colors } = useTheme(), { user, activeTenant } = useAuth();
  const [period, setPeriod] = useState<DailyPeriod>('month'), [currency, setCurrency] = useState<DailyCurrency>('UZS');
  const [today] = useState(shopToday), [openDay, setOpenDay] = useState<string | null>(null), [notesOpen, setNotesOpen] = useState(false);
  const [sharing, setSharing] = useState(false), [shareMessage, setShareMessage] = useState(''), [shareError, setShareError] = useState('');
  const range = dailyRange(period, today);
  const summary = useScopedQuery(dailySummaryPath(range, currency), parseDailySummary);
  const report = summary.data, days = report ? activeDailyRows(report.days) : [];
  const card = { backgroundColor: colors.surface, borderColor: colors.border };
  const share = async () => {
    if (!user || !activeTenant || sharing) return;
    setSharing(true); setShareError(''); setShareMessage('');
    try { setShareMessage(await shareDailySummary(user.id, activeTenant.id, range, currency)); }
    catch (failure) { setShareError(failureDetails(failure).message || 'Hisobot faylini ulashib bo‘lmadi.'); }
    finally { setSharing(false); }
  };
  const chip = (selected: boolean) => [styles.chip, { backgroundColor: selected ? colors.text : colors.surface, borderColor: colors.border }];
  return <View style={[styles.card, card]} testID="daily-summary">
    <Text style={[styles.heading, { color: colors.text }]}>Kunma-kun umumiy hisobot</Text>
    <Text style={{ color: colors.textSecondary }}>Kirim, ta’minotchiga to‘lov, savdo, qaytgan qarz, xarajat va sof foyda har kun bo‘yicha.</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {DAILY_PERIODS.map(option => <TouchableOpacity key={option.value} accessibilityRole="radio" accessibilityLabel={'Hisobot davri: ' + option.label} accessibilityState={{ checked: period === option.value }}
        onPress={() => { setPeriod(option.value); setOpenDay(null); }} style={chip(period === option.value)}>
        <Text style={{ color: period === option.value ? colors.surface : colors.text }}>{option.label}</Text>
      </TouchableOpacity>)}
      {(['UZS', 'USD'] as const).map(code => <TouchableOpacity key={code} accessibilityRole="radio" accessibilityLabel={'Hisobot valyutasi: ' + code} accessibilityState={{ checked: currency === code }}
        onPress={() => { setCurrency(code); setOpenDay(null); }} style={chip(currency === code)}>
        <Text style={{ color: currency === code ? colors.surface : colors.text }}>{code}</Text>
      </TouchableOpacity>)}
    </ScrollView>
    <ListState loading={summary.loading} error={summary.error} onRetry={summary.reload} />
    {report && <>
      <Text style={{ color: colors.textSecondary }}>{dailyDayLabel(report.dateFrom).slice(0, 10)} – {dailyDayLabel(report.dateTo).slice(0, 10)} · {report.currency}</Text>
      <View style={[styles.totals, { borderColor: colors.border }]} accessibilityLabel="Davr bo‘yicha jami">
        {DAILY_LINES.map(line => <View key={line.key} style={styles.metric}>
          <Text style={{ color: colors.textSecondary, flex: 1 }}>{line.label}</Text>
          <Text style={{ color: line.key === 'net_profit' && Number(report.totals.net_profit) < 0 ? colors.danger : colors.text, fontWeight: line.key === 'net_profit' || line.key === 'sales' ? '800' : '600', flexShrink: 1, textAlign: 'right' }}>
            {amount(report.totals, line.key, report.currency)}
          </Text>
        </View>)}
      </View>
      {shareError ? <Notice error>{shareError}</Notice> : null}
      {shareMessage ? <Notice>{shareMessage}</Notice> : null}
      <Button title="Excel faylini ulashish" variant="secondary" loading={sharing} onPress={share} />
      <Text style={[styles.subheading, { color: colors.text }]}>Kunlar</Text>
      {!days.length && <Notice>Bu davrda hech narsa bo‘lmagan.</Notice>}
      {days.length > 0 && days.length < report.days.length && <Text style={{ color: colors.textMuted }}>{report.days.length - days.length} kun harakatsiz o‘tdi, ular ko‘rsatilmadi.</Text>}
      {days.map(row => {
        const open = openDay === row.date;
        return <View key={row.date} style={[styles.day, { borderColor: colors.border }]}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={dailyDayLabel(row.date) + (open ? ', yopish' : ', batafsil')} accessibilityState={{ expanded: open }}
            onPress={() => setOpenDay(open ? null : row.date)} style={styles.dayHead}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>{dailyDayLabel(row.date)}</Text>
              <Text style={{ color: colors.textSecondary }}>Savdo {formatAmount(row.sales)} · {row.receipts} ta chek</Text>
              <Text style={{ color: Number(row.net_profit) < 0 ? colors.danger : colors.text }}>Sof foyda {formatAmount(row.net_profit)} {report.currency}</Text>
            </View>
            {open ? <ChevronUp size={20} color={colors.textSecondary} /> : <ChevronDown size={20} color={colors.textSecondary} />}
          </TouchableOpacity>
          {open && <View style={{ gap: 8, paddingTop: 8 }}>
            {DAILY_LINES.map(line => <View key={line.key} style={styles.metric}>
              <Text style={{ color: colors.textSecondary, flex: 1 }}>{line.label}</Text>
              <Text style={{ color: colors.text, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{amount(row, line.key, report.currency)}</Text>
            </View>)}
          </View>}
        </View>;
      })}
      {report.notes.length > 0 && <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: notesOpen }} onPress={() => setNotesOpen(value => !value)} style={styles.dayHead}>
        <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>Qanday hisoblanadi?</Text>
        {notesOpen ? <ChevronUp size={20} color={colors.textSecondary} /> : <ChevronDown size={20} color={colors.textSecondary} />}
      </TouchableOpacity>}
      {notesOpen && report.notes.map(note => <View key={note.label} style={{ gap: 2 }}>
        <Text style={{ color: colors.text, fontWeight: '600' }}>{note.label}</Text>
        <Text style={{ color: colors.textSecondary }}>{note.text}</Text>
      </View>)}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  card: { padding: 16, borderWidth: 1, borderRadius: 16, gap: 12 },
  heading: { fontSize: 17, fontWeight: '700' },
  subheading: { fontSize: 15, fontWeight: '700', marginTop: 4 },
  chip: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderWidth: 1, borderRadius: 12 },
  totals: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  metric: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  day: { borderTopWidth: 1, paddingTop: 10, gap: 4 },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
});
