import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { ListState } from '../../components/ui/ListState';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { rangeLabel, type DayRange } from '../../domain/dateRange';
import type { DailyCurrency } from './dailySummary';
import { ExcelShareButton } from './ExcelShareButton';
import { PERIOD_SHEETS, isWholeMonth, overviewValue, parsePeriodReport, periodExcel, periodReportPath, periodTitle } from './periodReport';

const FIRST_OPEN = ['sales', 'profit'];

/** The period (monthly) report: the overview page on the phone, every sheet in its Excel file. */
export function PeriodReportSection({ range, currency }: { range: DayRange; currency: DailyCurrency }) {
  const { colors } = useTheme();
  const report = useScopedQuery(periodReportPath(range, currency), parsePeriodReport);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (key: string) => open[key] ?? FIRST_OPEN.includes(key);
  const data = report.data;
  return <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]} testID="period-report">
    <Text style={[styles.heading, { color: colors.text }]}>{data?.title || periodTitle(range)}</Text>
    <Text style={{ color: colors.textSecondary }}>{rangeLabel(range)} · {currency}</Text>
    <Text style={{ color: colors.textSecondary }}>Excel faylida {PERIOD_SHEETS.length} varaq: {PERIOD_SHEETS.join(', ')}.</Text>
    <ExcelShareButton title={isWholeMonth(range) ? 'Excel: oylik hisobot' : 'Excel: davr hisoboti'} file={periodExcel(range, currency)} testID="period-report-excel" />
    <ListState loading={report.loading} error={report.error} onRetry={report.reload} />
    {data && data.overview.map(section => {
      const expanded = isOpen(section.key);
      return <View key={section.key} style={[styles.section, { borderColor: colors.border }]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={section.title + (expanded ? ', yopish' : ', ochish')} accessibilityState={{ expanded }}
          onPress={() => setOpen(current => ({ ...current, [section.key]: !expanded }))} style={styles.sectionHead}>
          <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>{section.title}</Text>
          {expanded ? <ChevronUp size={20} color={colors.textSecondary} /> : <ChevronDown size={20} color={colors.textSecondary} />}
        </TouchableOpacity>
        {expanded && section.rows.map(row => <View key={row.key} style={styles.row}>
          <View style={styles.metric}>
            <Text style={{ color: colors.textSecondary, flex: 1 }}>{row.label}</Text>
            <Text style={{ color: row.key === 'net_profit' && Number(row.value) < 0 ? colors.danger : colors.text, fontWeight: row.key === 'net_profit' || row.key === 'sales' ? '800' : '600', flexShrink: 1, textAlign: 'right' }}>
              {overviewValue(row, data.currency)}
            </Text>
          </View>
          {row.note ? <Text style={{ color: colors.textMuted, fontSize: 12 }}>{row.note}</Text> : null}
        </View>)}
      </View>;
    })}
    {data && data.productsCount > 0 && <Text style={{ color: colors.textMuted }}>Davrda {data.productsCount} xil tovar sotilgan: hammasi Excel faylining “Tovarlar” varag‘ida.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  card: { padding: 16, borderWidth: 1, borderRadius: 16, gap: 12 },
  heading: { fontSize: 17, fontWeight: '700' },
  section: { borderTopWidth: 1, paddingTop: 8, gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  row: { gap: 2 },
  metric: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
});
