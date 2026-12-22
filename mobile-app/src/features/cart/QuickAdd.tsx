import { useState } from 'react';
import { Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Plus, Scan, Search, X } from 'lucide-react-native';
import { request } from '../../api/client';
import { failureDetails } from '../../api/errors';
import { useDebounced } from '../../hooks/usePagedResource';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { useTheme } from '../../theme/ThemeContext';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { ProductMark } from '../../components/ui/ProductMark';
import { usePermissions } from '../auth/usePermissions';
import { catalogPhoto, parseVariant, priceFor, priceLabel, scaleQuantityOf, variantPrices, variantToCart, type CatalogVariant } from '../catalog/model';
import { showQuantity } from '../../domain/quantity';
import { isLowStock } from '../inventory/lowStock';
import { BarcodeScanner } from '../scanner/BarcodeScanner';
import { useCart } from './CartContext';

const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : Array.isArray((value as { results?: unknown })?.results) ? (value as { results: unknown[] }).results : [];
// Module-level, so the query keeps one parser and does not reload on every render.
const parseGoods = (value: unknown) => listOf(value).map(parseVariant);

/**
 * The till's one way in: type a name or a code and the matches come with their photo and the one
 * price this sale uses (the sale price, or the Ombor box's wholesale price). The scanner, and Enter
 * for a hardware scanner's exact code, add at once. Nothing shows until something is typed.
 */
export function QuickAdd({ onMessage }: { onMessage: (text: string, type?: 'success' | 'error') => void }) {
  const { colors } = useTheme(), { can } = usePermissions(), { addItem, partner, wholesale2, ready } = useCart();
  const mode = { partner, wholesale2 };
  const [query, setQuery] = useState(''), [scanning, setScanning] = useState(false);
  const focus = useFieldFocus();
  const search = useDebounced(query.trim());
  const found = useScopedQuery(search ? '/catalog/variants/?page=1&page_size=8&search=' + encodeURIComponent(search) : null, parseGoods);
  const rows = search ? found.data || [] : [];

  const add = (variant: CatalogVariant) => {
    if (!can('sales.add_sale')) { onMessage('Savdo uchun vakolat berilmagan.', 'error'); return false; }
    if (!ready) { onMessage('Savat yuklanishini kuting.', 'error'); return false; }
    const weight = scaleQuantityOf(variant);
    try { addItem({ ...variantToCart(variant, mode), quantity: weight ?? 1 }); }
    catch (error) { onMessage(failureDetails(error).message, 'error'); return false; }
    onMessage(weight ? `${variant.product_name}: ${weight} kg qo‘shildi` : `${variant.product_name} qo‘shildi`, 'success');
    return true;
  };
  // An exact code (barcode, code, SKU or a scale's label): added at once when it names one item.
  const addByCode = async (code: string, param: 'barcode' | 'lookup') => {
    try {
      const matches = listOf(await request(`/catalog/variants/?${param}=${encodeURIComponent(code)}`)).map(parseVariant);
      if (matches.length === 1) { if (add(matches[0])) setQuery(''); return; }
      onMessage(matches.length ? 'Bir nechta tovar topildi: ro‘yxatdan tanlang.' : `«${code}» bo‘yicha tovar topilmadi.`, 'error');
      if (matches.length) setQuery(code);
    } catch (error) { onMessage(failureDetails(error).message || 'Tovarni topib bo‘lmadi.', 'error'); }
  };

  return <View>
    <View style={[styles.bar, { backgroundColor: colors.surface, borderColor: colors.border }, focus.ring]}>
      <Search size={18} color={colors.textMuted} />
      <TextInput
        accessibilityLabel="Savatga tovar qidirish"
        placeholder="Tovar nomi yoki shtrix-kod"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { color: colors.text }, noOutline]}
        value={query}
        returnKeyType="search"
        onFocus={focus.onFocus}
        onBlur={focus.onBlur}
        onChangeText={setQuery}
        onSubmitEditing={() => { if (query.trim()) void addByCode(query.trim(), 'lookup'); }}
      />
      {query ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qidiruvni tozalash" onPress={() => setQuery('')} hitSlop={8} style={styles.icon}><X size={18} color={colors.textSecondary} /></TouchableOpacity> : null}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Shtrix-kod skanerlash" onPress={() => setScanning(true)} hitSlop={8} style={[styles.scan, { backgroundColor: colors.surfaceSecondary }]}>
        <Scan size={18} color={colors.text} />
      </TouchableOpacity>
    </View>
    {search ? <View testID="quick-add-list" style={[styles.list, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      {rows.map((variant, index) => {
        const name = variant.product_name + (variant.name && variant.name.toLowerCase() !== 'standart' ? ' · ' + variant.name : '');
        const prices = variantPrices(variant), photo = catalogPhoto(variant), out = !(Number(variant.stock_quantity) > 0), low = isLowStock(variant, variant.stock_quantity);
        return <TouchableOpacity key={variant.id} accessibilityRole="button" accessibilityLabel={name + ': savatga qo‘shish'} onPress={() => { add(variant); }} style={[styles.row, low ? { backgroundColor: colors.dangerSurface } : null, index ? { borderTopColor: colors.borderSubtle, borderTopWidth: 1 } : null]}>
          {photo
            ? <Image source={{ uri: photo }} style={[styles.photo, { backgroundColor: colors.surfaceSecondary }]} accessibilityIgnoresInvertColors />
            : <ProductMark name={variant.product_name} style={styles.photo} fontSize={14} />}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }} numberOfLines={2}>{name}</Text>
            {out ? <Text style={{ color: colors.danger, fontSize: 12, marginTop: 2 }}>Qolmagan</Text> : low ? <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '600', marginTop: 2 }}>Kam qoldi: {showQuantity(variant.stock_quantity)} {variant.unit}</Text> : null}
          </View>
          {/* One price: the sale price, or in green the wholesale one (the «Savat» badge names it). */}
          <Text accessibilityLabel={priceLabel(prices, mode) + ': ' + priceFor(prices, mode).toLocaleString('ru-RU')} style={{ color: partner ? colors.success : colors.text, fontWeight: '700', fontSize: 15 }}>{priceFor(prices, mode).toLocaleString('ru-RU')} {variant.currency === 'USD' ? '$' : 'so‘m'}</Text>
          <Plus size={20} color={colors.primaryAction} />
        </TouchableOpacity>;
      })}
      {!found.loading && !rows.length ? <Text style={{ color: colors.textSecondary, padding: 12 }}>{found.error ? 'Ro‘yxatni yuklab bo‘lmadi.' : 'Hech narsa topilmadi.'}</Text> : null}
    </View> : null}
    {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onCode={code => { setScanning(false); void addByCode(code, 'barcode'); }} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, marginHorizontal: 16, marginTop: 8, marginBottom: 8, paddingLeft: 12, paddingRight: 6, minHeight: 50 },
  input: { flex: 1, minWidth: 0, paddingVertical: 12, fontSize: 16 },
  icon: { padding: 8 },
  scan: { padding: 8, borderRadius: 10 },
  list: { marginHorizontal: 16, marginBottom: 8, borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10 },
  photo: { width: 48, height: 48, borderRadius: 10 },
});
