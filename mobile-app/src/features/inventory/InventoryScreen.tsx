import React, { useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { ArrowLeftRight, PackagePlus } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckMark } from '../../components/ui/CheckMark';
import { useCart } from '../cart/CartContext';
import { failureDetails } from '../../api/errors';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { usePermissions } from '../auth/usePermissions';
import { Page, Notice } from '../../components/ui/Page';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { ChoiceField } from '../../components/ui/ChoiceField';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { ListState } from '../../components/ui/ListState';
import { usePagedResource, useDebounced } from '../../hooks/usePagedResource';
import { requiredDecimal, formatAmount, positiveId } from '../reports/model';
import { useAuth } from '../auth/AuthContext';
import { getServerScope } from '../../api/environment';
import { InventoryOperationSheet, inventoryLabels } from './InventoryOperationSheet';
import { inventoryActions, type InventoryAction } from './commands';
import { movementLabel } from './movements';
import { offersTransfers } from './transfers';
import { isLowStock, lowStockText } from './lowStock';
import { Toast } from '../../components/ui/Toast';
import { useFeedback } from '../../hooks/useFeedback';

// What the shop sees once an inventory action is saved on the server.
const doneLabels: Record<InventoryAction, string> = {
  intake: 'Kirim saqlandi.', 'batch-intake': 'Kirim saqlandi.', adjust: 'Qoldiq tuzatildi.',
  'customer-return': 'Mijozdan qaytgan tovar qabul qilindi.', 'supplier-return': 'Tovar yetkazib beruvchiga qaytarildi.', 'write-off': 'Tovar hisobdan chiqarildi.',
  dispatch: 'Tovar filialga jo‘natildi.', receive: 'O‘tkazma qabul qilindi.', return: 'Tovar ortga jo‘natildi.', 'close-discrepancy': 'Tafovut yopildi.',
};

type Stock = { id: number; product_variant: number; product_name: string; variant_name: string; quantity: string; unit: string; currency: string; min_quantity?: string | null; last_cost_price?: string; supplier?: string; barcode?: string; sku?: string };
function stockRow(value: any): Stock {
  if (!value || typeof value.product_name !== 'string') throw Error('Ombor qatori tasdiqlanmadi.');
  return { ...value, id: positiveId(value.id), product_variant: positiveId(value.product_variant), quantity: requiredDecimal(value.quantity), unit: String(value.unit || ''), currency: String(value.currency || '') };
}
const detailRow = (value: any) => ({ ...value, id: positiveId(value?.id), quantity: requiredDecimal(value.quantity) });
export const InventoryScreen: React.FC = () => {
  const navigation = useAppNavigation(), { colors } = useTheme(), { can } = usePermissions();
  const allowed = can('inventory.view_stock');
  const { user, activeTenant } = useAuth();
  // Sending to a branch: an owner needs a second shop for it.
  const transfers = offersTransfers(user, can('inventory.transfer_stock'));
  const offered = (kind: InventoryAction) => can(inventoryActions[kind][1]) && (kind !== 'dispatch' || transfers);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [operation, setOperation] = useState<{ kind: InventoryAction; source?: any } | null>(null);
  const [search, setSearch] = useState(''), [sort, setSort] = useState('name_asc'), query = useDebounced(search.trim());
  const stock = usePagedResource(allowed ? '/inventory/stock/?' + new URLSearchParams({ search: query, sort }).toString() : null, stockRow);
  const [selected, setSelected] = useState<Stock | null>(null), [tab, setTab] = useState<'movements' | 'batches'>('movements');
  const [expiry, setExpiry] = useState('all');
  const feedback = useFeedback();
  // The sale's wholesale prices live here, as one plain box in the top corner. A tap: Ulgurji 1.
  // Holding it: Ulgurji 2 (the cheapest), with "2" in the box. Only for those allowed to see that
  // price: for everyone else holding does nothing and the box is an ordinary box (the cart, too,
  // never keeps Ulgurji 2 for them).
  const { partner, wholesale2, setPriceMode, ready } = useCart();
  const sells = can('sales.add_sale'), seesWholesale2 = can('catalog.view_wholesale2');
  const switchPrices = (next: { partner: boolean; wholesale2: boolean }) => {
    try { setPriceMode(next); }
    catch (error) { feedback.show(failureDetails(error).message, 'error'); return; }
    feedback.show(next.wholesale2 ? 'Savdo: Ulgurji 2 narxlar' : next.partner ? 'Savdo: Ulgurji 1 narxlar' : 'Savdo: sotuv narxlari', 'success');
  };
  const holdForWholesale2 = seesWholesale2 ? () => switchPrices({ partner: true, wholesale2: !wholesale2 }) : undefined;
  const priceBox = sells ? <TouchableOpacity testID="wholesale-box" accessibilityRole="checkbox" accessibilityLabel={wholesale2 ? 'Ulgurji 2 narxlar' : 'Ulgurji narxlar'}
    accessibilityState={{ checked: partner }} aria-checked={partner} hitSlop={10} disabled={!ready}
    onPress={() => switchPrices({ partner: !partner, wholesale2: false })}
    onLongPress={holdForWholesale2} delayLongPress={500}
    accessibilityActions={holdForWholesale2 ? [{ name: 'longpress', label: wholesale2 ? 'Ulgurji 1 ga qaytish' : 'Ulgurji 2' }] : undefined}
    onAccessibilityAction={holdForWholesale2 ? event => { if (event.nativeEvent.actionName === 'longpress') holdForWholesale2(); } : undefined}>
    <CheckMark checked={partner} mark={wholesale2 ? '2' : undefined} />
  </TouchableOpacity> : undefined;
  // "Kirim" from the Tovar page opens the intake straight away.
  const params = useLocalSearchParams<{ action?: string }>();
  const intakeAllowed = can('inventory.add_stock_intake');
  const shown = operation ?? (params.action === 'kirim' && intakeAllowed ? { kind: 'batch-intake' as InventoryAction } : null);
  const closeOperation = () => { setOperation(null); if (params.action) router.setParams({ action: '' }); };
  const details = usePagedResource(allowed && selected ? '/inventory/' + tab + '/?product_variant_id=' + selected.product_variant + (tab === 'batches' ? '&status=' + expiry : '') : null, detailRow);
  return <Page title="Ombor" onBack={navigation.goBack} insetBottom={false} scroll={false} headerRight={priceBox}>
    <View style={{ padding: 16, gap: 12 }}>
      <Input label="Ombordan qidirish" value={search} onChangeText={setSearch} placeholder="Tovar, shtrix-kod yoki artikul" />
      <Button title={sort === 'qty_asc' ? 'Qoldiq: kamidan ko‘piga' : 'Qoldiq bo‘yicha saralash'} variant="secondary" onPress={() => setSort(value => value === 'name_asc' ? 'qty_asc' : 'name_asc')} />
      {stock.count ? <Notice>Jami: {stock.count} ta tovar. Harakatlari uchun tovarni bosing.</Notice> : null}
      {!allowed && <Notice error>Ombor uchun vakolat berilmagan.</Notice>}
      {intakeAllowed && <Button title="Kirim" icon={<PackagePlus size={18} color={colors.primaryActionText} />} onPress={() => setOperation({ kind: 'batch-intake' })} />}
      {(['adjust', 'customer-return', 'supplier-return', 'write-off', 'dispatch'] as InventoryAction[]).some(offered) && <Button title="Boshqa ombor amallari" variant="secondary" onPress={() => setActionsOpen(true)} />}
      {transfers && <Button title="Filialga o‘tkazish" variant="secondary" icon={<ArrowLeftRight size={18} color={colors.primaryAction} />} onPress={() => navigation.navigate('Transfers')} />}
    </View>
    <FlatList keyboardShouldPersistTaps="handled" data={stock.rows} keyExtractor={item => String(item.id)} contentContainerStyle={{ padding: 16, gap: 12 }} refreshing={stock.loading} onRefresh={stock.reload}
      ListEmptyComponent={<ListState loading={stock.loading} error={stock.error} empty onRetry={stock.retry} emptyLabel="Ombor yozuvlari topilmadi." />}
      ListFooterComponent={<>{stock.rows.length > 0 && stock.error && <ListState error={stock.error} onRetry={stock.retry} />}{stock.hasMore && <Button title="Yana ombor qoldiqlari" variant="secondary" loading={stock.loadingMore} onPress={stock.loadMore} />}</>}
      renderItem={({ item }) => <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.product_name + ': ombor tafsilotlari'} onPress={() => { setSelected(item); setTab('movements'); }} style={{ padding: 16, borderWidth: 1, ...(isLowStock(item, item.quantity) ? { borderColor: colors.danger, backgroundColor: colors.dangerSurface } : { borderColor: colors.border, backgroundColor: colors.surface }), borderRadius: 14, gap: 7 }}>
        <Text style={{ color: colors.text, fontWeight: '700' }}>{item.product_name}</Text>
        <Notice>{item.variant_name} · {item.sku || item.barcode || '—'}</Notice>
        <Text style={{ color: Number(item.quantity) <= 0 || isLowStock(item, item.quantity) ? colors.danger : colors.text, fontSize: 18, fontWeight: '600' }}>{formatAmount(item.quantity, 3)} {item.unit}</Text>
        {isLowStock(item, item.quantity) ? <Text style={{ color: colors.danger, fontWeight: '600' }}>{lowStockText(item)}</Text> : null}
        {can('catalog.view_cost_price') && item.last_cost_price != null && <Notice>Asl narx: {formatAmount(item.last_cost_price)} {item.currency}</Notice>}
        {can('inventory.view_supplier') && item.supplier ? <Notice>{item.supplier}</Notice> : null}
      </TouchableOpacity>} />
    <BottomSheet visible={selected !== null} title={selected?.product_name || 'Ombor tafsilotlari'} onClose={() => setSelected(null)}>
      <View style={{ gap: 12, maxHeight: 430 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(['intake', 'adjust', 'customer-return', 'supplier-return', 'write-off', 'dispatch'] as InventoryAction[]).filter(offered).map(kind => <Button key={kind} title={inventoryLabels[kind]} size="sm" variant="secondary" onPress={() => { const source = selected; setSelected(null); setOperation({ kind, source }); }} />)}</View>
        <View style={{ flexDirection: 'row', gap: 8 }}><Button title="Harakatlar" variant={tab === 'movements' ? 'primary' : 'secondary'} onPress={() => setTab('movements')} /><Button title="Partiyalar" variant={tab === 'batches' ? 'primary' : 'secondary'} onPress={() => setTab('batches')} /></View>
        {tab === 'batches' && <ChoiceField label="Partiya muddati" value={expiry} options={[{ value: 'all', label: 'Barchasi' }, { value: 'expired', label: 'Muddati o‘tgan' }, { value: 'soon', label: '30 kun ichida' }, { value: 'unknown', label: 'Belgilanmagan' }, { value: 'valid', label: 'Yaroqli' }]} onChange={setExpiry} />}
        <FlatList keyboardShouldPersistTaps="handled" data={details.rows} keyExtractor={item => String(item.id)} contentContainerStyle={{ gap: 14 }} ListEmptyComponent={<ListState loading={details.loading} error={details.error} empty onRetry={details.retry} emptyLabel="Yozuvlar yo‘q." />} ListFooterComponent={details.hasMore ? <Button title="Yana ombor tafsilotlari" loading={details.loadingMore} onPress={details.loadMore} /> : undefined} renderItem={({ item }) => <View style={{ gap: 5, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.border }}>
          <Text style={{ color: colors.text }}>{formatAmount(item.quantity, 3)} {item.unit || selected?.unit} · {tab === 'movements' ? movementLabel(item) : item.batch_code || '#' + item.id}</Text>
          <Notice>{tab === 'movements' ? item.created_at : item.received_on}</Notice>
          {tab === 'batches' && <Notice error={item.expiry_status === 'expired'}>Yaroqlilik: {item.expires_on || 'Ko‘rsatilmagan'}{item.expiry_status === 'expired' ? ' · Muddati o‘tgan' : ''}</Notice>}
          {can('catalog.view_cost_price') && item.cost_price != null && <Notice>Asl narx: {formatAmount(item.cost_price)} {item.currency || selected?.currency}</Notice>}
          {can('inventory.view_supplier') && item.supplier ? <Notice>{item.supplier}</Notice> : null}
        </View>} />
      </View>
    </BottomSheet>
    <BottomSheet visible={actionsOpen} title="Ombor amallari" onClose={() => setActionsOpen(false)} scrollable>
      <View style={{ gap: 10 }}>{(['adjust', 'customer-return', 'supplier-return', 'write-off', 'dispatch'] as InventoryAction[]).filter(offered).map(kind => <Button key={kind} title={inventoryLabels[kind]} variant="secondary" onPress={() => { setActionsOpen(false); setOperation({ kind }); }} />)}</View>
    </BottomSheet>
    {shown && user && activeTenant && <InventoryOperationSheet key={[getServerScope(), user.id, activeTenant.id, shown.kind, shown.source?.id || 'new'].join(':')} kind={shown.kind} source={shown.source} onClose={closeOperation} onSaved={message => { stock.reload(); details.reload(); feedback.show(message || doneLabels[shown.kind], 'success'); }} />}
    <Toast type={feedback.type} visible={Boolean(feedback.message)} message={feedback.message || ''} onDismiss={() => feedback.show(null)} />
  </Page>;
};
