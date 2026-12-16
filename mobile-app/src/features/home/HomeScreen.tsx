import { hasPermission } from '../auth/permissions';
import { usePermissions } from '../auth/usePermissions';
import React, { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { Archive, ArrowLeftRight, Clock, Package, Plus, Receipt } from 'lucide-react-native';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { Button } from '../../components/ui/Button';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { radius, spacing, typography } from '../../theme/tokens';
import { request } from '../../api/client';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { formatAmount, positiveId, requiredDecimal } from '../reports/model';
import { NotificationBell } from '../notifications/NotificationBell';
import { ShiftCard } from '../cashbox/ShiftCard';
import { parseShift } from '../cashbox/model';
import { PendingOperationsCard } from '../sync/PendingOperationsCard';
import { offersTransfers } from '../inventory/transfers';

export const HomeScreen: React.FC = () => {
  const navigation = useNavigation();
  const { colors, isDark } = useTheme();
  const { user, activeTenant } = useAuth();
  const { canOpen } = usePermissions();
  const canDashboard = hasPermission(user, activeTenant, 'analytics.view_dashboard');
  const canSales = hasPermission(user, activeTenant, 'sales.view_sale');

  const [refreshing, setRefreshing] = useState(false), [loadError, setLoadError] = useState('');
  const dashboard = useScopedQuery(canDashboard ? '/analytics/dashboard/?period=today' : null, homeDashboard);
  const sales = useScopedQuery(canSales ? '/sales/?page=1&page_size=5' : null, homeSales);
  const canShift = hasPermission(user, activeTenant, 'cashbox.view_cashbox') && canOpen('Cashbox');
  const shift = useScopedQuery(canShift ? '/cashbox/shift/current/?compact=true' : null, parseShift);
  // Back on the home screen after closing or opening the shift: show its new state.
  const firstFocus = useRef(true), reloadShift = shift.reload;
  useFocusEffect(useCallback(() => { if (firstFocus.current) { firstFocus.current = false; return; } void reloadShift(); }, [reloadShift]));
  const metrics = dashboard.data || { todaySales: '—', salesCount: '—', debtSum: '—' };
  const recentSales = sales.data || [];
  const onRefresh = async () => {
    setRefreshing(true); setLoadError('');
    await Promise.all([dashboard.reload(), sales.reload(), shift.reload()]);
    setRefreshing(false);
  };

  const todayDateStr = new Date().toLocaleDateString('uz-UZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Tashkent',
  });

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        onOpenDrawer={() => navigation.openDrawer()}
        rightAction={
          <View style={styles.headerRight}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Do‘konni almashtirish" onPress={() => navigation.navigate('Stores')} style={[styles.storeBadge, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <Text style={[styles.storeBadgeText, { color: colors.text }]} numberOfLines={1}>
                {activeTenant?.name || 'Markaziy'} ∨
              </Text>
            </TouchableOpacity>
            <NotificationBell />
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {(loadError || dashboard.error || sales.error) ? <View style={{ padding: 16, gap: 8 }}><Text accessibilityRole="alert" style={{ color: colors.danger }}>{loadError || dashboard.error?.message || sales.error?.message}</Text><Button title="Ma’lumotlarni qayta yuklash" variant="secondary" onPress={onRefresh} /></View> : null}
        {/* Title row */}
        <View style={styles.titleRow}>
          <Text style={[styles.pageTitle, { color: colors.text }]}>Bugungi holat</Text>
          <Text style={[styles.dateText, { color: colors.textSecondary }]}>{todayDateStr}</Text>
        </View>

        {/* Today at a glance: one strong card instead of four small ones. */}
        {canDashboard && (
          <TouchableOpacity
            activeOpacity={0.9}
            accessibilityRole="button"
            accessibilityLabel={`Bugungi savdo: ${metrics.todaySales} so‘m. Hisobotlarni ochish`}
            disabled={!canOpen('Reports')}
            accessibilityState={{ disabled: !canOpen('Reports') }}
            onPress={() => navigation.navigate('Reports')}
            style={[styles.hero, { backgroundColor: isDark ? HERO_DARK : HERO_LIGHT }]}
          >
            <View style={styles.heroTop}>
              <Text style={styles.heroLabel}>Bugungi savdo</Text>
              <View style={styles.heroChip}>
                <Text style={styles.heroChipText} numberOfLines={1}>{activeTenant?.name || 'Markaziy'}</Text>
              </View>
            </View>
            <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>
              {metrics.todaySales}<Text style={styles.heroUnit}> so‘m</Text>
            </Text>
            <View style={styles.heroStats}>
              <View style={styles.heroStat}>
                <Text style={styles.heroStatLabel}>Cheklar</Text>
                <Text style={styles.heroStatValue} numberOfLines={1}>{metrics.salesCount}</Text>
              </View>
              {canOpen('Qarz') ? <>
                <View style={styles.heroDivider} />
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>Mijozlar qarzi</Text>
                  <Text style={styles.heroStatValue} numberOfLines={1}>{metrics.debtSum}</Text>
                </View>
              </> : null}
            </View>
          </TouchableOpacity>
        )}

        <PendingOperationsCard />
        {shift.data ? <ShiftCard shift={shift.data} /> : null}

        {/* Main actions: the sale first and biggest, the rest beside it. */}
        <View style={styles.actionsGrid}>
          {canOpen('Savdo') && (
            <ActionTile
              label="Yangi savdo"
              hint="Kassani ochish"
              icon={<Plus size={20} color={colors.primaryActionText} />}
              main
              onPress={() => navigation.navigate('Savdo')}
            />
          )}
          {canOpen('Tovar') && (
            <ActionTile label="Tovar" hint="Katalog va narxlar" icon={<Package size={20} color={colors.primaryAction} />} onPress={() => navigation.navigate('Tovar')} />
          )}
          {canOpen('Qarz') && (
            <ActionTile label="Qarz" hint="Nasiya va to‘lovlar" icon={<Clock size={20} color={colors.primaryAction} />} onPress={() => navigation.navigate('Qarz')} />
          )}
          {canOpen('Inventory') && (
            <ActionTile label="Ombor" hint="Qoldiq va kirim" icon={<Archive size={20} color={colors.primaryAction} />} onPress={() => navigation.navigate('Inventory')} />
          )}
          {offersTransfers(user, canOpen('Transfers')) && (
            <ActionTile label="Filialga o‘tkazish" hint="Tovarni boshqa do‘konga jo‘natish" icon={<ArrowLeftRight size={20} color={colors.primaryAction} />} onPress={() => navigation.navigate('Transfers')} />
          )}
        </View>

        {/* Recent Sales Section */}
        {canSales && <><View style={styles.recentSectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>So&#39;nggi savdolar</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => navigation.navigate('SalesHistory')}>
            <Text style={[styles.viewAllText, { color: colors.primaryAction }]}>Barchasi ›</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.salesListCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {recentSales.map((sale, idx) => (
            <TouchableOpacity accessibilityRole="button"
              key={sale.id}
              style={[
                styles.saleRow,
                idx < recentSales.length - 1 && { borderBottomColor: colors.borderSubtle, borderBottomWidth: 1 },
              ]}
              onPress={() => {
                request('/sales/' + sale.id + '/').then(record => navigation.navigate('ReceiptView', { sale: record })).catch(error => setLoadError(error.message));
              }}
            >
              <View style={[styles.receiptIconWrapper, { backgroundColor: isDark ? 'rgba(194, 155, 255, 0.14)' : 'rgba(142, 59, 235, 0.10)' }]}>
                <Receipt size={18} color={colors.primaryAction} />
              </View>

              <View style={styles.saleDetails}>
                <View style={styles.saleTitleRow}>
                  <Text style={[styles.saleReceiptNum, { color: colors.text }]}>{sale.receiptNumber}</Text>
                  <Text style={[styles.saleCustomer, { color: colors.text }]} numberOfLines={1}>
                    {sale.customerName}
                  </Text>
                </View>
                <Text style={[styles.saleSubtext, { color: colors.textSecondary }]}>
                  {sale.time} • {sale.itemsCount} ta tovar
                </Text>
              </View>

              <View style={styles.saleAmountWrapper}>
                <Text style={[styles.saleAmount, { color: colors.text }]}>{sale.amount} {sale.currency}</Text>
                <Text style={[styles.saleChevron, { color: colors.textMuted }]}>›</Text>
              </View>
            </TouchableOpacity>
          ))}
        </View></>}
      </ScrollView>
    </View>
  );
};

const HERO_LIGHT = '#7A2AD6';
const HERO_DARK = '#5E1DB0';

const ActionTile: React.FC<{ label: string; hint: string; icon: React.ReactNode; main?: boolean; onPress: () => void }> = ({ label, hint, icon, main, onPress }) => {
  const { colors, isDark } = useTheme();
  const tint = isDark ? 'rgba(194, 155, 255, 0.14)' : 'rgba(142, 59, 235, 0.10)';
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      activeOpacity={0.85}
      onPress={onPress}
      style={[styles.actionTile, main
        ? { backgroundColor: colors.primaryActionBg, borderColor: colors.primaryActionBg }
        : { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
    >
      <View style={[styles.actionIcon, { backgroundColor: main ? 'rgba(255, 255, 255, 0.2)' : tint }]}>{icon}</View>
      <Text style={[styles.actionLabel, { color: main ? colors.primaryActionText : colors.text }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.actionHint, { color: main ? colors.primaryActionText : colors.textSecondary }]} numberOfLines={1}>{hint}</Text>
    </TouchableOpacity>
  );
};

function homeDashboard(value: any) {
  const kpi = value?.kpi || value;
  if (!kpi || (kpi.total_sales_uzs == null && kpi.today_sales_sum == null)) throw Error('Server bosh sahifa statistikasini tasdiqlamadi.');
  return { todaySales: formatAmount(kpi.total_sales_uzs ?? kpi.today_sales_sum), salesCount: kpi.sales_count == null ? '—' : String(kpi.sales_count), debtSum: kpi.total_debt_uzs == null && kpi.debt_sum == null ? '—' : formatAmount(kpi.total_debt_uzs ?? kpi.debt_sum) };
}
function homeSales(value: any) {
  const rows = Array.isArray(value) ? value : value?.results;
  if (!Array.isArray(rows)) throw Error('Server so‘nggi savdolarni tasdiqlamadi.');
  return rows.map((sale: any) => ({ id: positiveId(sale.id), receiptNumber: '#' + (sale.receipt_number || sale.id), customerName: sale.counterparty_name || 'Umumiy mijoz', time: sale.created_at ? new Date(sale.created_at).toLocaleString('uz-UZ') : '', itemsCount: sale.items?.length ?? '—', amount: formatAmount(requiredDecimal(sale.total_amount)), currency: sale.currency || 'UZS' }));
}
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  storeBadge: {
    maxWidth: 120,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginRight: spacing.sm,
  },
  storeBadgeText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  bellBtn: {
    padding: spacing.xs,
    position: 'relative',
  },
  bellDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  scrollContent: {
    padding: spacing.lg,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  pageTitle: {
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
  },
  dateText: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.medium,
  },
  hero: {
    borderRadius: 20,
    padding: spacing.lg,
    marginBottom: spacing.lg,
    shadowColor: '#5A189A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 18,
    elevation: 6,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  heroLabel: {
    color: 'rgba(255, 255, 255, 0.86)',
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  heroChip: {
    maxWidth: '55%',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  heroChipText: {
    color: '#FFFFFF',
    fontSize: typography.size.xs,
    fontWeight: typography.weight.semibold,
  },
  heroValue: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '800',
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  heroUnit: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.semibold,
    color: 'rgba(255, 255, 255, 0.86)',
  },
  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.2)',
  },
  heroStat: {
    flex: 1,
  },
  heroDivider: {
    width: 1,
    alignSelf: 'stretch',
    marginHorizontal: spacing.md,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  heroStatLabel: {
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  heroStatValue: {
    color: '#FFFFFF',
    fontSize: typography.size.lg,
    fontWeight: typography.weight.bold,
    marginTop: 2,
  },
  actionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginBottom: spacing.xl,
  },
  actionTile: {
    width: '47.5%',
    flexGrow: 1,
    padding: spacing.md,
    borderRadius: 16,
    borderWidth: 1,
  },
  actionIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  actionLabel: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.bold,
  },
  actionHint: {
    fontSize: typography.size.xs,
    marginTop: 2,
    opacity: 0.9,
  },
  recentSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.bold,
  },
  viewAllText: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.medium,
  },
  salesListCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  saleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
  },
  receiptIconWrapper: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  saleDetails: {
    flex: 1,
  },
  saleTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  saleReceiptNum: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.bold,
    marginRight: spacing.sm,
  },
  saleCustomer: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.medium,
    flex: 1,
  },
  saleSubtext: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  saleAmountWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  saleAmount: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.bold,
  },
  saleChevron: {
    fontSize: typography.size.md,
    marginLeft: spacing.xs,
  },
});
