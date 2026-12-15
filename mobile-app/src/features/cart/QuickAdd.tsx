import { useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Plus, Scan, X } from 'lucide-react-native';
import { request } from '../../api/client';
import { failureDetails } from '../../api/errors';
import { useDebounced } from '../../hooks/usePagedResource';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { useTheme } from '../../theme/ThemeContext';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { usePermissions } from '../auth/usePermissions';
import { parseVariant, scaleQuantityOf, variantToCart, type CatalogVariant } from '../catalog/model';
import { BarcodeScanner } from '../scanner/BarcodeScanner';
import { useCart } from './CartContext';

const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : Array.isArray((value as { results?: unknown })?.results) ? (value as { results: unknown[] }).results : [];
// Module-level, so the query keeps one parser and does not reload on every render.
const parseGoods = (value: unknown) => listOf(value).map(parseVariant);

/**
 * Adds goods without leaving the till: the shop's best sellers when the box is empty, matches
 * while typing, the scanner, and Enter for a hardware scanner's exact code. One tap adds one.
 */
export function QuickAdd({ onMessage }: { onMessage: (text: string, type?: 'success' | 'error') => void }) {
  const { colors } = useTheme(), { can } = usePermissions(), { addItem, partner, ready } = useCart();
  const [query, setQuery] = useState(''), [open, setOpen] = useState(false), [scanning, setScanning] = useState(false);
  const focus = useFieldFocus({ onFocus: () => setOpen(true) });
  const search = useDebounced(query.trim());
  const found = useScopedQuery(open ? '/catalog/variants/?ordering=popular&page=1&page_size=6' + (search ? '&search=' + encodeURIComponent(search) : '') : null, parseGoods);
  const goods = { rows: found.data || [], loading: found.loading, error: found.error };

  const add = (variant: CatalogVariant) => {
    if (!can('sales.add_sale')) { onMessage('Savdo uchun vakolat berilmagan.', 'error'); return false; }
    if (!ready) { onMessage('Savat yuklanishini kuting.', 'error'); return false; }
    const weight = scaleQuantityOf(variant);
    try { addItem({ ...variantToCart(variant, partner), quantity: weight ?? 1 }); }
    catch (error) { onMessage(failureDetails(error).message, 'error'); return false; }
    onMessage(weight ? `${variant.product_name}: ${weight} kg qo‘shildi` : `${variant.product_name} qo‘shildi`, 'success');
    return true;
  };
  // An exact code (barcode, code, SKU or a scale's label): added at once when it names one item.
  const addByCode = async (code: string, param: 'barcode' | 'lookup') => {
    try {
      const rows = listOf(await request(`/catalog/variants/?${param}=${encodeURIComponent(code)}`)).map(parseVariant);
      if (rows.length === 1) { if (add(rows[0])) setQuery(''); return; }
      onMessage(rows.length ? 'Bir nechta tovar topildi: ro‘yxatdan tanlang.' : `«${code}» bo‘yicha tovar topilmadi.`, 'error');
      if (rows.length) { setQuery(code); setOpen(true); }
    } catch (error) { onMessage(failureDetails(error).message || 'Tovarni topib bo‘lmadi.', 'error'); }
  };
  const close = () => { setOpen(false); setQuery(''); };

  return <View>
    <View style={[styles.bar, { backgroundColor: colors.surface, borderColor: colors.border }, focus.ring]}>
      <TextInput
        accessibilityLabel="Savatga tovar qidirish"
        placeholder="Tovar qo‘shish: nom, kod yoki shtrix-kod"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { color: colors.text }, noOutline]}
        value={query}
        returnKeyType="search"
        onFocus={focus.onFocus}
        onBlur={focus.onBlur}
        onChangeText={value => { setQuery(value); setOpen(true); }}
        onSubmitEditing={() => { if (query.trim()) void addByCode(query.trim(), 'lookup'); }}
      />
      {open ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qidiruvni yopish" onPress={close} hitSlop={8} style={styles.icon}><X size={18} color={colors.textSecondary} /></TouchableOpacity> : null}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Shtrix-kod skanerlash" onPress={() => setScanning(true)} hitSlop={8} style={styles.icon}>
        <Scan size={18} color={colors.text} />
      </TouchableOpacity>
    </View>
    {open ? <View testID="quick-add-list" style={[styles.list, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Text style={[styles.heading, { color: colors.textMuted }]}>{search ? 'TOPILGANLAR' : 'KO‘P SOTILADIGANLAR'}</Text>
      {goods.rows.map(variant => {
        const name = variant.product_name + (variant.name && variant.name.toLowerCase() !== 'standart' ? ' · ' + variant.name : '');
        const price = Number(variant.price_recommended || variant.price_min || 0).toLocaleString('ru-RU');
        return <TouchableOpacity key={variant.id} accessibilityRole="button" accessibilityLabel={name + ': savatga qo‘shish'} onPress={() => { add(variant); }} style={[styles.row, { borderTopColor: colors.borderSubtle }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontWeight: '600' }} numberOfLines={1}>{name}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{price} {variant.currency === 'USD' ? '$' : 'so‘m'} · Qoldiq: {Number(variant.stock_quantity).toLocaleString('ru-RU', { maximumFractionDigits: 3 })} {variant.unit}</Text>
          </View>
          <Plus size={18} color={colors.primaryAction} />
        </TouchableOpacity>;
      })}
      {!goods.loading && !goods.rows.length ? <Text style={{ color: colors.textSecondary, padding: 10 }}>{goods.error ? 'Ro‘yxatni yuklab bo‘lmadi.' : 'Hech narsa topilmadi.'}</Text> : null}
    </View> : null}
    {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onCode={code => { setScanning(false); void addByCode(code, 'barcode'); }} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, marginHorizontal: 16, marginVertical: 8, paddingLeft: 12 },
  input: { flex: 1, paddingVertical: 10, fontSize: 15 },
  icon: { padding: 10 },
  list: { marginHorizontal: 16, marginBottom: 8, borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  heading: { fontSize: 11, fontWeight: '700', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1 },
});
