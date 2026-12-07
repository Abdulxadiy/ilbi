import React, { useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { usePermissions } from '../auth/usePermissions';
import { useTheme } from '../../theme/ThemeContext';
import { Page, Notice } from '../../components/ui/Page';
import { Button } from '../../components/ui/Button';
import { ListState } from '../../components/ui/ListState';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { request, assertAuthScope, captureAuthScope } from '../../api/client';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { usePagedResource } from '../../hooks/usePagedResource';
import { cashReportHtml, formatAmount, parseCashReport, parseDashboard, type CashReport } from './model';
import { failureDetails } from '../../api/errors';
import { DateRangeFilter } from '../../components/ui/DateRangeFilter';
import { dashboardQuery, presetRange, rangeFileName, rangeLabel, rangeParams, shopToday, type DayRange, type RangeChoice } from '../../domain/dateRange';
import { DailySummarySection } from './DailySummarySection';
import { PeriodReportSection } from './PeriodReportSection';
import { ExcelShareButton } from './ExcelShareButton';
import { REPORT_MAX_DAYS, type DailyCurrency } from './dailySummary';
import { queryOf } from './excelFile';

/** Days with sales shown on the phone; the rest are in the day-by-day report and its Excel file. */
const CHART_DAYS = 31;
export const ReportsScreen: React.FC = () => {
  const navigation = useAppNavigation(), { colors } = useTheme(), { can, isOwner } = usePermissions();
  // One period for the whole screen: statistics, the period report, day by day and the Z-reports.
  const [today] = useState(shopToday);
  const [choice, setChoice] = useState<RangeChoice>('month'), [range, setRange] = useState<DayRange>(() => presetRange('month', today));
  const [currency, setCurrency] = useState<DailyCurrency>('UZS');
  const canDashboard = can('analytics.view_dashboard'), canProfit = canDashboard && can('catalog.view_cost_price'), canCash = can('cashbox.view_cashbox');
  const analytics = useScopedQuery(canDashboard ? '/analytics/dashboard/?' + dashboardQuery(range, today, choice) : null, parseDashboard);
  const reports = usePagedResource(canCash ? '/cashbox/reports/' + queryOf(rangeParams(range)) : null, parseCashReport);
  const [selectedId, setSelectedId] = useState<number | null>(null), [sharing, setSharing] = useState(false), [shareError, setShareError] = useState('');
  const exportLock = useRef(false);
  const selected = useScopedQuery(selectedId && can('cashbox.view_cashbox') ? '/cashbox/reports/' + selectedId + '/' : null, parseCashReport);
  const share = async (report: CashReport) => {
    if (exportLock.current) return;
    exportLock.current = true; setSharing(true); setShareError('');
    const scope = captureAuthScope();
    try {
      // Read the authoritative finalized report immediately before export.
      const latest = parseCashReport(await request('/cashbox/reports/' + report.id + '/'));
      assertAuthScope(scope);
      if (latest.id !== report.id) throw Error('Server so‘ralgan hisobotni tasdiqlamadi.');
      const html = cashReportHtml(latest);
      if (!(await Sharing.isAvailableAsync())) throw Error('Ushbu qurilmada fayl ulashish mavjud emas.');
      const { uri } = await Print.printToFileAsync({ html });
      assertAuthScope(scope);
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Z-hisobotni ulashish', UTI: 'com.adobe.pdf' });
    } catch (failure) { setShareError(failureDetails(failure).message || 'Hisobotni ulashib bo‘lmadi.'); }
    finally { exportLock.current = false; setSharing(false); }
  };
  const kpi = analytics.data?.kpi;
  const card = { backgroundColor: colors.surface, borderColor: colors.border };
  const chartDays = analytics.data ? analytics.data.chart.filter(row => row.sales_count > 0 || Number(row.total_sales_uzs) !== 0 || Number(row.total_sales_usd) !== 0).reverse() : [];
  const chip = (on: boolean) => [styles.period, { backgroundColor: on ? colors.text : colors.surface, borderColor: on ? colors.text : colors.border }];
  return <Page title="Hisobotlar" onBack={navigation.goBack} insetBottom={false}>
    {(canDashboard || canCash) && <View style={[styles.card, card]} testID="reports-period">
      <DateRangeFilter label="Hisobot davri" value={range} choice={choice} maxDays={REPORT_MAX_DAYS} today={today} testID="reports-range"
        onChange={(next, nextChoice) => { setRange(next); setChoice(nextChoice); }} />
      {canProfit && <View style={styles.currencies}>
        <Text style={{ color: colors.textSecondary, flex: 1 }}>Hisobot valyutasi</Text>
        {(['UZS', 'USD'] as const).map(code => <TouchableOpacity key={code} accessibilityRole="radio" accessibilityLabel={'Hisobot valyutasi: ' + code} accessibilityState={{ checked: currency === code }}
          onPress={() => setCurrency(code)} style={chip(currency === code)}><Text style={{ color: currency === code ? colors.surface : colors.text, fontWeight: '600' }}>{code}</Text></TouchableOpacity>)}
      </View>}
    </View>}
    {canDashboard && <>
      <ListState loading={analytics.loading} error={analytics.error} onRetry={analytics.reload} />
      {kpi && <View style={[styles.card, card]}>
        <Text style={[styles.heading, { color: colors.text }]}>Savdo statistikasi</Text>
        <Text style={{ color: colors.textSecondary }}>{rangeLabel(range)}</Text>
        <Metric label="Jami savdo" value={formatAmount(kpi.total_sales_uzs) + ' UZS'} />
        {Number(kpi.total_sales_usd) !== 0 && <Metric label="Jami savdo (USD)" value={formatAmount(kpi.total_sales_usd) + ' USD'} />}
        <Metric label="Savdolar soni" value={String(kpi.sales_count)} />
        <Metric label="O‘rtacha chek" value={formatAmount(kpi.average_check_uzs) + ' UZS'} />
        <Metric label="Naqd savdo" value={formatAmount(kpi.cash_revenue_uzs) + ' UZS'} />
        <Metric label="Karta savdo" value={formatAmount(kpi.card_revenue_uzs) + ' UZS'} />
        <Metric label="Nasiya savdo" value={formatAmount(kpi.debt_sales_uzs) + ' UZS'} />
        <Metric label="Jami qaytmagan qarz" value={formatAmount(kpi.total_debt_uzs) + ' UZS'} />
        <Button title="Statistikani yangilash" variant="secondary" onPress={analytics.reload} />
      </View>}
      {/* With the cost permission the day-by-day report below lists the days in full. */}
      {!canProfit && chartDays.length > 0 && <View style={[styles.card, card]}>
        <Text style={[styles.heading, { color: colors.text }]}>Kunlar bo‘yicha savdo</Text>
        {chartDays.slice(0, CHART_DAYS).map((row, index) => <Metric key={row.date + ':' + index} label={row.date} value={formatAmount(row.total_sales_uzs) + ' UZS · ' + row.sales_count + ' ta'} />)}
        {chartDays.length > CHART_DAYS && <Text style={{ color: colors.textMuted }}>Yana {chartDays.length - CHART_DAYS} kun: hammasi kunma-kun hisobotda va Excel faylida.</Text>}
      </View>}
    </>}
    {/* Cost and profit: the server asks for both permissions too. */}
    {canProfit && <PeriodReportSection range={range} currency={currency} />}
    {canProfit && <DailySummarySection range={range} currency={currency} />}
    {canCash && <View style={[styles.card, card]}>
      <Text style={[styles.heading, { color: colors.text }]}>Saqlangan Z-hisobotlar</Text>
      <Notice>{rangeLabel(range)} oralig‘ida yopilgan smenalar. Statistika smenani yopmaydi.</Notice>
      {isOwner && <ExcelShareButton title="Excel: Z-hisobotlar" testID="z-reports-excel"
        file={{ path: '/cashbox/reports/export/' + queryOf(rangeParams(range)), fileName: rangeFileName('ilbi-z-hisobotlar', range), dialogTitle: 'Z-hisobotlar (Excel)' }} />}
      <ListState loading={reports.loading} error={reports.error} empty={!reports.rows.length} onRetry={reports.retry} emptyLabel="Bu davrda yopilgan smena hisoboti yo‘q." />
      {reports.rows.map(report => <TouchableOpacity key={report.id} accessibilityRole="button" accessibilityLabel={'Z-hisobot #' + report.id} onPress={() => { setSelectedId(report.id); setShareError(''); }} style={[styles.report, { borderColor: colors.border }]}>
        <Text style={{ color: colors.text, fontWeight: '600' }}>Z-hisobot #{report.id} · {report.date}</Text>
        <Text style={{ color: colors.textSecondary }}>{report.closed_by_name || '—'} · {report.is_closed ? 'Yopilgan' : 'Ochiq'}</Text>
        <Text style={{ color: colors.text }}>Naqd: {formatAmount(report.actual_cash_uzs)} UZS</Text>
      </TouchableOpacity>)}
      {reports.hasMore && <Button title="Yana hisobotlar" variant="secondary" loading={reports.loadingMore} onPress={reports.loadMore} />}
    </View>}
    {!canDashboard && !canCash && <Notice error>Hisobotlarni ko‘rish uchun vakolat berilmagan.</Notice>}
    <BottomSheet visible={selectedId !== null} title={'Z-hisobot #' + selectedId} scrollable onClose={() => { if (!sharing) setSelectedId(null); }}>
      <ListState loading={selected.loading} error={selected.error} onRetry={selected.reload} />
      {selected.data && <View style={{ gap: 12 }}>
        <Notice>{selected.data.date} · {selected.data.closed_by_name || '—'}</Notice>
        <Metric label="Kutilgan naqd" value={formatAmount(selected.data.expected_cash_uzs) + ' UZS'} />
        <Metric label="Sanab chiqilgan naqd" value={formatAmount(selected.data.actual_cash_uzs) + ' UZS'} />
        <Metric label="Tafovut" value={formatAmount(selected.data.discrepancy_uzs) + ' UZS'} />
        {Number(selected.data.discount_uzs) > 0 ? <Metric label="Chegirma (savdodan ayrilgan)" value={formatAmount(selected.data.discount_uzs) + ' UZS'} /> : null}
        {Number(selected.data.promotion_uzs) > 0 ? <Metric label="Aksiyalar (savdodan ayrilgan)" value={formatAmount(selected.data.promotion_uzs) + ' UZS'} /> : null}
        {Number(selected.data.bonus_uzs) > 0 ? <Metric label="Bonus bilan to‘landi" value={formatAmount(selected.data.bonus_uzs) + ' UZS'} /> : null}
        {selected.data.discrepancy_reason ? <Notice>{selected.data.discrepancy_reason}</Notice> : null}
        {shareError ? <Notice error>{shareError}</Notice> : null}
        <Button title="Z-hisobotni PDF ulashish" disabled={!selected.data.is_closed} loading={sharing} onPress={() => share(selected.data!)} />
      </View>}
    </BottomSheet>
  </Page>;
};
function Metric({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return <View style={styles.metric}><Text style={{ color: colors.textSecondary, flex: 1 }}>{label}</Text><Text style={{ color: colors.text, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{value}</Text></View>;
}
const styles = StyleSheet.create({ card: { padding: 16, borderWidth: 1, borderRadius: 16, gap: 14 }, heading: { fontSize: 17, fontWeight: '700' }, period: { minHeight: 40, paddingHorizontal: 16, justifyContent: 'center', borderWidth: 1, borderRadius: 12 }, currencies: { flexDirection: 'row', alignItems: 'center', gap: 8 }, metric: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 }, report: { borderTopWidth: 1, paddingVertical: 14, gap: 5 } });
