import React, { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ArrowRight, PackageCheck, Send, Store } from 'lucide-react-native';
import { Page, Notice, Retry } from '../../components/ui/Page';
import { Button } from '../../components/ui/Button';
import { Banner } from '../../components/ui/Banner';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { ListState } from '../../components/ui/ListState';
import { Toast } from '../../components/ui/Toast';
import { getServerScope } from '../../api/environment';
import { usePagedResource } from '../../hooks/usePagedResource';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { useFeedback } from '../../hooks/useFeedback';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { safeDisplayText } from '../../security/presentation';
import { useTheme } from '../../theme/ThemeContext';
import { useTone } from '../../theme/tone';
import { useAuth } from '../auth/AuthContext';
import { usePermissions } from '../auth/usePermissions';
import { formatAmount } from '../reports/model';
import { InventoryOperationSheet } from './InventoryOperationSheet';
import type { InventoryAction } from './commands';
import { arrivesAtOnce, parseTransferOptions, transferGoods, transferRow, transferStatusLabels, transferTime, type TransferRow } from './transfers';

const doneLabels: Partial<Record<InventoryAction, string>> = {
  receive: 'O‘tkazma qabul qilindi.', return: 'Tovar ortga jo‘natildi.', 'close-discrepancy': 'Tafovut yopildi.',
};
const filters = [{ value: 'all', label: 'Barchasi' }, { value: 'pending', label: 'Yo‘lda' }, { value: 'discrepancy', label: 'Tafovut' }];

/**
 * Goods to another shop of the same owner (filial): one button to send, what waits to be
 * received here, and the latest transfers. The owner's own shops get the goods at once.
 */
export const TransfersScreen: React.FC = () => {
  const navigation = useAppNavigation(), { colors } = useTheme();
  const { user, activeTenant } = useAuth(), { can, isOwner } = usePermissions();
  const allowed = can('inventory.transfer_stock');
  const [revision, setRevision] = useState(0), [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState<TransferRow | null>(null);
  const [operation, setOperation] = useState<{ kind: InventoryAction; source?: TransferRow } | null>(null);
  const feedback = useFeedback();
  const options = useScopedQuery(allowed ? '/inventory/operations/transfer-options/' : null, parseTransferOptions);
  const incoming = usePagedResource(allowed ? '/inventory/transfers/?status=pending&revision=' + revision : null, transferRow);
  const list = usePagedResource(allowed ? '/inventory/transfers/?revision=' + revision + (filter === 'all' ? '' : '&status=' + filter) : null, transferRow);
  const waiting = incoming.rows.filter(row => row.destination_tenant === activeTenant?.id);
  const targets = options.data?.targets || [];
  const instant = targets.length > 0 && targets.every(target => arrivesAtOnce(user, activeTenant, target.id));
  const reload = () => { setRevision(value => value + 1); void options.reload(); };
  const open = (kind: InventoryAction, source?: TransferRow) => { setSelected(null); setOperation({ kind, source }); };
  const there = targets.length === 1 ? targets[0].name : targets.length > 1 ? `${targets.length} ta filialdan biri` : '—';

  return <Page title="Filialga o‘tkazish" onBack={navigation.goBack} insetBottom={false} scroll={false}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={false} onRefresh={reload} />}>
      {!allowed ? <Notice error>Filialga o‘tkazish uchun vakolat berilmagan.</Notice> : <>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.route}>
            <ShopEnd label="Shu do‘kon" name={activeTenant?.name || ''} />
            <ArrowRight size={20} color={colors.textTertiary} />
            <ShopEnd label="Filial" name={there} />
          </View>
          <Button title="Tovar jo‘natish" size="lg" fullWidth icon={<Send size={18} color={colors.primaryActionText} />}
            disabled={!targets.length} onPress={() => open('dispatch')} />
          {targets.length ? <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {instant ? 'Ikkala do‘kon ham sizniki: tovar darhol o‘tadi, qabul qilish shart emas.' : 'Tovar filialda qabul qilingach, uning qoldig‘iga qo‘shiladi.'}
          </Text> : null}
        </View>
        {options.error ? <Retry error={options.error.message || 'Filiallar ro‘yxati yuklanmadi.'} retry={() => { void options.reload(); }} /> : null}
        {options.data && !targets.length ? <Banner kind="warning" text={user?.role === 'owner'
          ? 'Boshqa filial yo‘q. Tovar faqat sizning boshqa faol do‘koningizga o‘tadi: ikkinchi do‘kon ochilgach, u shu yerda chiqadi.'
          : 'Boshqa filial yo‘q: tovar faqat shu do‘kon egasining boshqa faol do‘koniga o‘tadi.'} /> : null}

        {waiting.length ? <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Qabul qilish kerak · {waiting.length}</Text>
          {waiting.map(row => <View key={row.id} style={[styles.waiting, { backgroundColor: colors.surface, borderColor: colors.primaryAction }]}>
            <TransferLine row={row} tenantId={activeTenant?.id} />
            <Button title="Qabul qilish" accessibilityLabel={`O‘tkazma #${row.id}ni qabul qilish`} onPress={() => open('receive', row)} />
          </View>)}
        </View> : null}

        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>Oxirgi o‘tkazmalar</Text>
          <View style={styles.filters}>
            {filters.map(item => <TouchableOpacity key={item.value} accessibilityRole="radio" accessibilityLabel={'Ko‘rsatish: ' + item.label}
              accessibilityState={{ checked: filter === item.value }} onPress={() => setFilter(item.value)}
              style={[styles.chip, { borderColor: filter === item.value ? colors.primaryAction : colors.border, backgroundColor: filter === item.value ? colors.primaryAction : colors.surface }]}>
              <Text style={{ color: filter === item.value ? colors.primaryActionText : colors.text, fontWeight: '600' }}>{item.label}</Text>
            </TouchableOpacity>)}
          </View>
          {!list.rows.length ? <ListState loading={list.loading} error={list.error} empty onRetry={list.retry} emptyLabel="Hali o‘tkazma yo‘q." /> : null}
          {list.rows.map(row => <TouchableOpacity key={row.id} accessibilityRole="button"
            accessibilityLabel={`O‘tkazma #${row.id}: ${row.source_tenant_name} → ${row.destination_tenant_name}, ${transferStatusLabels[row.status]}`}
            onPress={() => setSelected(row)} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <TransferLine row={row} tenantId={activeTenant?.id} />
          </TouchableOpacity>)}
          {list.rows.length > 0 && list.error ? <ListState error={list.error} onRetry={list.retry} /> : null}
          {list.hasMore ? <Button title="Yana o‘tkazmalar" variant="secondary" loading={list.loadingMore} onPress={list.loadMore} /> : null}
        </View>
      </>}
    </ScrollView>

    <BottomSheet visible={Boolean(selected)} title={'O‘tkazma #' + (selected?.id || '')} onClose={() => setSelected(null)} scrollable>
      {selected ? <View style={styles.details}>
        <Notice>{safeDisplayText(selected.source_tenant_name, '')} → {safeDisplayText(selected.destination_tenant_name, '')} · {transferStatusLabels[selected.status]} · {transferTime(selected.sent_at)}</Notice>
        {selected.items.map(item => <View key={item.id} style={[styles.item, { borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '600' }}>{item.source_product_name}{item.source_variant_name && item.source_variant_name.toLowerCase() !== 'standart' ? ' · ' + item.source_variant_name : ''}</Text>
          <Notice>Jo‘natildi: {formatAmount(item.quantity_sent, 3)} · qabul: {formatAmount(item.quantity_received, 3)}</Notice>
          {Number(item.quantity_returned) || Number(item.quantity_return_in_transit)
            ? <Notice>Ortga qaytgan: {formatAmount(item.quantity_returned, 3)} · ortga yo‘lda: {formatAmount(item.quantity_return_in_transit, 3)}</Notice> : null}
          {item.discrepancy_reason ? <Notice error>{item.discrepancy_reason}</Notice> : null}
        </View>)}
        {selected.note ? <Notice>{selected.note}</Notice> : null}
        {selected.destination_tenant === activeTenant?.id && selected.status === 'pending' ? <Button title="Qabul qilish" onPress={() => open('receive', selected)} /> : null}
        {selected.destination_tenant === activeTenant?.id && selected.kind === 'internal' && selected.status !== 'pending'
          ? <Button title="Ortga qaytarish" variant="secondary" onPress={() => open('return', selected)} /> : null}
        {isOwner && selected.source_tenant === activeTenant?.id && selected.status === 'discrepancy'
          ? <Button title="Tafovutni yopish" variant="danger" onPress={() => open('close-discrepancy', selected)} /> : null}
      </View> : null}
    </BottomSheet>
    {operation && user && activeTenant ? <InventoryOperationSheet key={[getServerScope(), user.id, activeTenant.id, operation.kind, operation.source?.id || 'new'].join(':')}
      kind={operation.kind} source={operation.source} onClose={() => setOperation(null)}
      onSaved={message => { reload(); feedback.show(message || doneLabels[operation.kind] || 'Saqlandi.', 'success'); }} /> : null}
    <Toast type={feedback.type} visible={Boolean(feedback.message)} message={feedback.message || ''} onDismiss={() => feedback.show(null)} />
  </Page>;
};

function ShopEnd({ label, name }: { label: string; name: string }) {
  const { colors } = useTheme(), tone = useTone();
  return <View style={styles.end}>
    <View style={[styles.endIcon, { backgroundColor: tone.tint }]}><Store size={18} color={colors.primaryAction} /></View>
    <Text style={[styles.endLabel, { color: colors.textSecondary }]}>{label}</Text>
    <Text numberOfLines={2} style={[styles.endName, { color: colors.text }]}>{safeDisplayText(name, '—')}</Text>
  </View>;
}

/** One transfer: where it went (or came from), what it carried, when, and its state. */
function TransferLine({ row, tenantId }: { row: TransferRow; tenantId?: number }) {
  const { colors } = useTheme(), tone = useTone();
  const outgoing = row.source_tenant === tenantId;
  const look = row.status === 'pending' ? { bg: tone.warnBg, ink: tone.warnText } : row.status === 'discrepancy' ? { bg: tone.outBg, ink: tone.outText }
    : row.status === 'closed' ? { bg: colors.surfaceSecondary, ink: colors.textSecondary } : { bg: tone.inBg, ink: tone.inText };
  const Icon = outgoing ? Send : PackageCheck;
  return <View style={styles.line}>
    <View style={[styles.lineIcon, { backgroundColor: tone.tint }]}><Icon size={18} color={colors.primaryAction} /></View>
    <View style={styles.lineText}>
      <Text numberOfLines={1} style={[styles.lineTitle, { color: colors.text }]}>
        {outgoing ? '→ ' + safeDisplayText(row.destination_tenant_name, '') : '← ' + safeDisplayText(row.source_tenant_name, '')}
      </Text>
      <Text numberOfLines={1} style={{ color: colors.textSecondary }}>{safeDisplayText(transferGoods(row), '')}</Text>
      <Text style={[styles.lineMeta, { color: colors.textTertiary }]}>{transferTime(row.sent_at)} · #{row.id}{row.kind === 'return' ? ' · ortga qaytish' : ''}</Text>
    </View>
    <View style={[styles.status, { backgroundColor: look.bg }]}><Text style={[styles.statusText, { color: look.ink }]}>{transferStatusLabels[row.status]}</Text></View>
  </View>;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 14 },
  route: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  end: { flex: 1, alignItems: 'center', gap: 4 },
  endIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  endLabel: { fontSize: 12, fontWeight: '600' },
  endName: { fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  hint: { fontSize: 13, lineHeight: 19, textAlign: 'center' },
  section: { gap: 10 },
  sectionTitle: { fontSize: 17, fontWeight: '800' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderRadius: 20 },
  waiting: { borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 12 },
  row: { borderWidth: 1, borderRadius: 16, padding: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lineIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  lineText: { flex: 1, minWidth: 0, gap: 2 },
  lineTitle: { fontSize: 15, fontWeight: '700' },
  lineMeta: { fontSize: 12 },
  status: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  statusText: { fontSize: 12, fontWeight: '700' },
  details: { gap: 12 },
  item: { gap: 5, paddingVertical: 8, borderBottomWidth: 1 },
});
