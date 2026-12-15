import React, { useRef, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { usePermissions } from '../auth/usePermissions';
import { Page, Notice } from '../../components/ui/Page';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { ListState } from '../../components/ui/ListState';
import { usePagedResource } from '../../hooks/usePagedResource';
import { failureDetails } from '../../api/errors';
import { fieldErrors } from '../../api/validation';
import { documentDate } from '../receipts/documentModel';
import { BarcodeScanner } from '../scanner/BarcodeScanner';
import {
  countQuantity, differenceText, lineName, minusOne, parseCountLine, parseOpenStocktake, quantityText, removeCount, sendCount,
  type CountLine, type OpenStocktake,
} from './model';

type Message = { text: string; error?: boolean };
const failureText = (error: unknown, code?: string) => {
  const failure = failureDetails(error);
  if (failure.status === 404 && failure.data?.code === 'barcode_not_found') return `Bu shtrix-kod bo‘yicha tovar topilmadi${code ? `: ${code}` : ''}. Kodni tekshiring yoki tovarni katalogga qo‘shing.`;
  if (failure.status === 0) return 'Internet yoki server bilan aloqa uzildi: oxirgi sanoq yozilmagan bo‘lishi mumkin. Ro‘yxatni tekshiring.';
  return failure.message || 'Sanoq yozilmadi.';
};

/** Counting into one open stocktake: camera or hand scanner adds one, a typed number replaces. */
function CountingView({ stocktake, onBack }: { stocktake: OpenStocktake; onBack: () => void }) {
  const { colors } = useTheme();
  const [scanning, setScanning] = useState(false), [code, setCode] = useState('');
  const [last, setLast] = useState<CountLine | null>(null), [message, setMessage] = useState<Message | null>(null);
  const [exact, setExact] = useState(''), [exactError, setExactError] = useState(''), [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CountLine | null>(null), [removeBusy, setRemoveBusy] = useState(false);
  const sequence = useRef(0);
  const mine = usePagedResource(`/inventory/documents/${stocktake.id}/counts/?mine=true`, parseCountLine);
  const closed = stocktake.completion_pending;

  // Answers can come back out of order; only the newest count updates "Oxirgi".
  const count = async (input: Parameters<typeof sendCount>[1], scannedCode?: string) => {
    const mark = ++sequence.current;
    try {
      const line = await sendCount(stocktake.id, input);
      if (mark !== sequence.current) return true;
      setLast(line); setExact(''); setExactError('');
      setMessage({ text: `${lineName(line)}: ${quantityText(line.quantity, line.unit)} sanaldi.` });
      return true;
    } catch (error) {
      if (mark === sequence.current) setMessage({ text: failureText(error, scannedCode), error: true });
      return false;
    }
  };
  const scan = (value: string) => {
    const barcode = value.trim();
    if (!barcode || closed) return;
    void count({ barcode, quantity: '1', mode: 'add' }, barcode);
  };
  const submitCode = () => { const value = code; setCode(''); scan(value); };
  const change = async (quantity: string, mode: 'add' | 'set') => {
    if (!last || busy) return;
    setBusy(true);
    try { await count({ product_variant_id: last.product_variant, quantity, mode }); } finally { setBusy(false); }
  };
  const writeExact = async () => {
    if (!last) return;
    let quantity: string;
    try { quantity = countQuantity(exact, last.unit); } catch (error) { setExactError(fieldErrors(error).quantity || 'Miqdorni tekshiring.'); return; }
    await change(quantity, 'set');
  };
  const remove = async () => {
    if (!removing || removeBusy) return;
    setRemoveBusy(true);
    try {
      await removeCount(stocktake.id, removing.id);
      if (last?.id === removing.id) setLast(null);
      setMessage({ text: `${lineName(removing)} sanoqdan olib tashlandi.` });
      setRemoving(null);
    } catch (error) { setMessage({ text: failureText(error), error: true }); setRemoving(null); } finally { setRemoveBusy(false); }
  };

  const header = <View style={{ gap: 12, paddingBottom: 4 }}>
    <Notice>{stocktake.scope_label}{stocktake.note ? ` · ${stocktake.note}` : ''}</Notice>
    {closed ? <Notice error>Bu inventarizatsiya yakunlanmoqda: sanash to‘xtatildi.</Notice> : <>
      <Button title="Kamera bilan sanash" onPress={() => { setMessage(null); setScanning(true); }} />
      <Input label="Shtrix-kod (qo‘l skaneri yoki klaviatura)" value={code} onChangeText={setCode} onSubmitEditing={submitCode}
        returnKeyType="done" submitBehavior="submit" autoCapitalize="none" autoCorrect={false} keyboardType="default" />
      <Button title="Kod bo‘yicha +1" variant="secondary" disabled={!code.trim()} onPress={submitCode} />
    </>}
    {message ? <Notice error={message.error}>{message.text}</Notice> : null}
    {last && !closed ? <View accessibilityLabel="Oxirgi sanalgan tovar" style={{ padding: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 14, gap: 10 }}>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>{lineName(last)}</Text>
      <Text style={{ color: colors.text, fontSize: 22, fontWeight: '800' }}>{quantityText(last.quantity, last.unit)}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title="−1" size="sm" variant="secondary" disabled={busy || last.quantity === '0.000'} onPress={() => { void change(minusOne(last.quantity), 'set'); }} />
        <Button title="+1" size="sm" variant="secondary" disabled={busy} onPress={() => { void change('1', 'add'); }} />
      </View>
      <Input label="Aniq soni" placeholder={last.unit} value={exact} error={exactError} keyboardType="decimal-pad" onChangeText={value => { setExact(value); setExactError(''); }} onSubmitEditing={() => { void writeExact(); }} />
      <Button title="Sonini yozish" variant="secondary" loading={busy} disabled={!exact.trim()} onPress={() => { void writeExact(); }} />
    </View> : null}
    <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 4 }}>Men sanaganlar ({mine.count})</Text>
  </View>;

  return <Page title={`Inventarizatsiya ${stocktake.display_number}`} onBack={onBack} scroll={false} insetBottom={false}>
    <FlatList data={mine.rows} keyExtractor={line => String(line.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 10 }}
      refreshing={mine.loading} onRefresh={mine.reload} ListHeaderComponent={header}
      ListEmptyComponent={<ListState loading={mine.loading} error={mine.error} empty onRetry={mine.retry} emptyLabel="Siz hali hech narsa sanamadingiz." />}
      ListFooterComponent={mine.hasMore ? <Button title="Yana" variant="secondary" loading={mine.loadingMore} onPress={mine.loadMore} /> : undefined}
      renderItem={({ item }) => <View style={{ padding: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 14, gap: 6 }}>
        <Text style={{ color: colors.text, fontWeight: '700' }}>{lineName(item)}</Text>
        <Notice>{[item.sku, item.barcode].filter(Boolean).join(' · ')}{item.note ? ` · ${item.note}` : ''}</Notice>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>{quantityText(item.quantity, item.unit)}</Text>
        {item.expected_quantity != null && item.difference != null ? <Notice>Tizimda: {quantityText(item.expected_quantity, item.unit)} · Farq: {differenceText(item.difference)}</Notice> : null}
        {!closed ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button title="Tahrirlash" size="sm" variant="secondary" accessibilityLabel={`${lineName(item)}: tahrirlash`} onPress={() => { setLast(item); setExact(''); setMessage(null); }} />
          <Button title="Olib tashlash" size="sm" variant="ghost" accessibilityLabel={`${lineName(item)}: sanoqdan olib tashlash`} onPress={() => setRemoving(item)} />
        </View> : null}
      </View>} />
    {scanning ? <BarcodeScanner continuous title="Kamera bilan sanash" closeLabel="Sanashni to‘xtatish"
      hint="Har bir tovar shtrix-kodini kameraga ko‘rsating: har biri sanoqqa 1 qo‘shadi. Bir xil tovar ko‘p bo‘lsa, sonini keyin “Aniq soni”ga yozing."
      status={message ? <Notice error={message.error}>{message.text}</Notice> : null}
      onCode={scan} onClose={() => setScanning(false)} /> : null}
    <BottomSheet visible={Boolean(removing)} title="Sanoqdan olib tashlash" onClose={() => { if (!removeBusy) setRemoving(null); }}>
      <Notice>{removing ? `“${lineName(removing)}” sanalmagan holatga qaytadi. Topilmagan tovar uchun olib tashlamang, 0 yozing.` : ''}</Notice>
      <Button title="Olib tashlash" variant="danger" loading={removeBusy} onPress={() => { void remove(); }} />
      <Button title="Orqaga" variant="secondary" disabled={removeBusy} onPress={() => setRemoving(null)} />
    </BottomSheet>
  </Page>;
}

export const StocktakeScreen: React.FC = () => {
  const navigation = useAppNavigation(), { colors } = useTheme(), { can } = usePermissions();
  const allowed = can('inventory.count_stock') || can('inventory.adjust_stock');
  const open = usePagedResource(allowed ? '/inventory/documents/open-stocktakes/' : null, parseOpenStocktake);
  const [selected, setSelected] = useState<OpenStocktake | null>(null);
  // The list reloads after each count; the counting view keeps its stocktake, refreshed when the list has it.
  const current = selected ? open.rows.find(row => row.id === selected.id) || selected : null;
  if (current) return <CountingView stocktake={current} onBack={() => { setSelected(null); void open.reload(); }} />;
  return <Page title="Inventarizatsiya" onBack={navigation.goBack} scroll={false} insetBottom={false}>
    <View style={{ padding: 16, gap: 12 }}>
      <Notice>Ochiq inventarizatsiyani tanlang va tovarlarni kamera yoki skaner bilan sanang. Sanash qoldiqni o‘zgartirmaydi; inventarizatsiyani ochish va yakunlash veb yoki kompyuter ilovasida.</Notice>
      {!allowed && <Notice error>Inventarizatsiyada sanash uchun vakolat berilmagan.</Notice>}
    </View>
    <FlatList keyboardShouldPersistTaps="handled" data={open.rows} keyExtractor={row => String(row.id)} contentContainerStyle={{ padding: 16, gap: 12 }} refreshing={open.loading} onRefresh={open.reload}
      ListEmptyComponent={<ListState loading={open.loading} error={open.error} empty onRetry={open.retry} emptyLabel="Ochiq inventarizatsiya yo‘q. Rahbar yangisini ochganda shu yerda ko‘rinadi." />}
      renderItem={({ item }) => <View style={{ padding: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 14, gap: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>{item.display_number}</Text>
          <Badge label={item.completion_pending ? 'Yakunlanmoqda' : 'Qoralama'} variant="warning" />
        </View>
        <Text style={{ color: colors.text }}>{item.scope_label}</Text>
        <Notice>{item.lines_count} ta tovar sanaldi{item.note ? ` · ${item.note}` : ''}</Notice>
        <Notice>{item.created_by_name}{item.created_at ? ` · ${documentDate(item.created_at)}` : ''}</Notice>
        <Button title="Sanashni boshlash" disabled={item.completion_pending} accessibilityLabel={`${item.display_number}: sanashni boshlash`} onPress={() => setSelected(item)} />
      </View>} />
  </Page>;
};
