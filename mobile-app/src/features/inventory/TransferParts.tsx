import { useState } from 'react';
import { FlatList, Image, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Check, Minus, Plus, Scan, Store, X } from 'lucide-react-native';
import { request } from '../../api/client';
import { failureDetails } from '../../api/errors';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Input } from '../../components/ui/Input';
import { ProductMark } from '../../components/ui/ProductMark';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { useDebounced } from '../../hooks/usePagedResource';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { safeDisplayText } from '../../security/presentation';
import { useTheme } from '../../theme/ThemeContext';
import { useTone } from '../../theme/tone';
import { catalogPhoto, parseVariant, type CatalogVariant } from '../catalog/model';
import { BarcodeScanner } from '../scanner/BarcodeScanner';
import { NEW_CATEGORY, quantityLabel, stepQuantity } from './transfers';

const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : Array.isArray((value as { results?: unknown })?.results) ? (value as { results: unknown[] }).results : [];
// Module-level, so the query keeps one parser and does not reload on every render.
const parseGoods = (value: unknown) => listOf(value).map(parseVariant);

/** "Choy" or "Choy · 1 kg": the variant only when it says more than "Standart". */
export const goodsTitle = (product: string, variant?: string | null) => product + (variant && variant.toLowerCase() !== 'standart' ? ' · ' + variant : '');

/** A goods photo, or its coloured initials when it has none. */
export function GoodsThumb({ name, image, size = 44 }: { name: string; image?: string | null; size?: number }) {
  const box = { width: size, height: size, borderRadius: 12 };
  return image ? <Image source={{ uri: image }} style={box} accessibilityIgnoresInvertColors /> : <ProductMark name={name} style={box} fontSize={size > 40 ? 15 : 13} />;
}

/** − 3 + : big targets for the thumb, and the number can still be typed. */
export function QuantityStepper({ label, value, unit, onChange, disabled = false, error }: {
  label: string; value: string; unit?: string; onChange: (value: string) => void; disabled?: boolean; error?: string;
}) {
  const { colors } = useTheme(), focus = useFieldFocus({ error: Boolean(error) });
  const button = (delta: 1 | -1) => <TouchableOpacity accessibilityRole="button" accessibilityLabel={label + (delta > 0 ? ': bittaga oshirish' : ': bittaga kamaytirish')}
    accessibilityState={{ disabled }} disabled={disabled} onPress={() => onChange(stepQuantity(value, delta))} hitSlop={4}
    style={[styles.stepButton, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary, opacity: disabled ? 0.5 : 1 }]}>
    {delta > 0 ? <Plus size={18} color={colors.text} /> : <Minus size={18} color={colors.text} />}
  </TouchableOpacity>;
  return <View style={{ gap: 4 }}>
    <View style={styles.stepper}>
      {button(-1)}
      <View style={[styles.stepField, { borderColor: error ? colors.danger : colors.border, backgroundColor: colors.surface }, focus.ring]}>
        <TextInput accessibilityLabel={label} aria-invalid={Boolean(error)} value={value} editable={!disabled} keyboardType="decimal-pad" selectTextOnFocus
          onFocus={focus.onFocus} onBlur={focus.onBlur} onChangeText={onChange} style={[styles.stepInput, { color: colors.text }, noOutline]} />
        {unit ? <Text style={[styles.stepUnit, { color: colors.textSecondary }]}>{unit}</Text> : null}
      </View>
      {button(1)}
    </View>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 13 }}>{safeDisplayText(error)}</Text> : null}
  </View>;
}

/** The branch the goods go to: cards with the shop's name, the chosen one marked. */
export function ShopChoice({ targets, value, onChange, disabled = false, error }: {
  targets: { id: number; name: string }[]; value: number | null; onChange: (id: number) => void; disabled?: boolean; error?: string;
}) {
  const { colors } = useTheme(), tone = useTone();
  return <View style={{ gap: 8 }}>
    <Text style={[styles.label, { color: colors.textSecondary }]}>Qaysi filialga</Text>
    <View style={styles.shops}>
      {targets.map(target => {
        const on = target.id === value;
        return <TouchableOpacity key={target.id} accessibilityRole="radio" accessibilityLabel={'Qaysi filialga: ' + target.name} accessibilityState={{ checked: on, disabled }}
          disabled={disabled} onPress={() => onChange(target.id)}
          style={[styles.shop, { borderColor: on ? colors.primaryAction : colors.border, backgroundColor: on ? tone.tint : colors.surface }]}>
          <View style={[styles.shopIcon, { backgroundColor: on ? colors.primaryAction : colors.surfaceSecondary }]}><Store size={16} color={on ? colors.primaryActionText : colors.textSecondary} /></View>
          <Text numberOfLines={2} style={[styles.shopName, { color: colors.text }]}>{safeDisplayText(target.name, '—')}</Text>
          {on ? <Check size={18} color={colors.primaryAction} /> : null}
        </TouchableOpacity>;
      })}
    </View>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{safeDisplayText(error)}</Text> : null}
  </View>;
}

/**
 * Finds goods to send without leaving the form: what sells most while the box is empty, matches
 * while typing (only goods in stock), the camera, and Enter for an exact code. One tap adds one.
 */
export function GoodsSearch({ onPick, picked, disabled = false, onMessage, onOpenChange }: {
  onPick: (variant: CatalogVariant) => void; picked: (number | null)[]; disabled?: boolean; onMessage: (text: string) => void; onOpenChange?: (open: boolean) => void;
}) {
  const { colors } = useTheme(), tone = useTone();
  const [query, setQuery] = useState(''), [open, setShown] = useState(false), [scanning, setScanning] = useState(false);
  const setOpen = (value: boolean) => { setShown(value); onOpenChange?.(value); };
  const focus = useFieldFocus({ onFocus: () => setOpen(true) });
  const search = useDebounced(query.trim());
  const found = useScopedQuery(open && !disabled ? '/catalog/variants/?in_stock=true&ordering=popular&page=1&page_size=6' + (search ? '&search=' + encodeURIComponent(search) : '') : null, parseGoods);
  const rows = found.data || [];
  const pick = (variant: CatalogVariant) => { onPick(variant); setQuery(''); };
  const byCode = async (code: string, param: 'barcode' | 'lookup') => {
    try {
      const matches = listOf(await request(`/catalog/variants/?${param}=${encodeURIComponent(code)}`)).map(parseVariant);
      if (matches.length === 1) { pick(matches[0]); return; }
      onMessage(matches.length ? 'Bir nechta tovar topildi: ro‘yxatdan tanlang.' : `«${code}» bo‘yicha tovar topilmadi.`);
      if (matches.length) { setQuery(code); setOpen(true); }
    } catch (failure) { onMessage(failureDetails(failure).message || 'Tovarni topib bo‘lmadi.'); }
  };
  return <View style={{ gap: 8 }}>
    <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }, focus.ring]}>
      <TextInput accessibilityLabel="Jo‘natish uchun tovar qidirish" placeholder="Nomi, kodi yoki shtrix-kodi" placeholderTextColor={colors.textMuted}
        style={[styles.searchInput, { color: colors.text }, noOutline]} value={query} editable={!disabled} returnKeyType="search"
        onFocus={focus.onFocus} onBlur={focus.onBlur} onChangeText={value => { setQuery(value); setOpen(true); }}
        onSubmitEditing={() => { if (query.trim()) void byCode(query.trim(), 'lookup'); }} />
      {open ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qidiruvni yopish" onPress={() => { setOpen(false); setQuery(''); }} hitSlop={8} style={styles.searchIcon}><X size={18} color={colors.textSecondary} /></TouchableOpacity> : null}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Shtrix-kodni skanerlash" disabled={disabled} onPress={() => setScanning(true)} hitSlop={8}
        style={[styles.scan, { backgroundColor: tone.tint }]}><Scan size={18} color={colors.primaryAction} /></TouchableOpacity>
    </View>
    {open ? <View testID="transfer-goods-list" style={[styles.results, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Text style={[styles.resultsHeading, { color: colors.textMuted }]}>{search ? 'TOPILGANLAR (OMBORDA BORLARI)' : 'KO‘P SOTILADIGANLAR'}</Text>
      {rows.map(variant => {
        const title = goodsTitle(variant.product_name, variant.name), already = picked.includes(variant.id);
        return <TouchableOpacity key={variant.id} accessibilityRole="button" accessibilityLabel={title + (already ? ': yana bitta qo‘shish' : ': ro‘yxatga qo‘shish')}
          onPress={() => pick(variant)} style={[styles.result, { borderTopColor: colors.borderSubtle }]}>
          <GoodsThumb name={variant.product_name} image={catalogPhoto(variant)} size={38} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600' }}>{title}</Text>
            <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 12 }}>{[variant.barcode, `Qoldiq: ${quantityLabel(variant.stock_quantity)} ${variant.unit}`].filter(Boolean).join(' · ')}</Text>
          </View>
          {already ? <Text style={[styles.more, { color: colors.primaryAction, backgroundColor: tone.tint }]}>+1</Text> : <Plus size={18} color={colors.primaryAction} />}
        </TouchableOpacity>;
      })}
      {!found.loading && !rows.length ? <Text style={{ color: colors.textSecondary, padding: 12 }}>{found.error ? 'Ro‘yxatni yuklab bo‘lmadi.' : search ? 'Omborda bunday tovar topilmadi.' : 'Omborda tovar yo‘q.'}</Text> : null}
    </View> : null}
    {scanning ? <BarcodeScanner title="Jo‘natiladigan tovarni skanerlash" hint="Kodni kamera markazida ushlang: tovar ro‘yxatga 1 tadan qo‘shiladi."
      onClose={() => setScanning(false)} onCode={code => { setScanning(false); void byCode(code, 'barcode'); }} /> : null}
  </View>;
}

/**
 * Which category of this shop new goods go into: one of its own (in the goods' currency), or a
 * new one named right here. A list with a search box, since a shop can have many categories.
 */
export function CategoryPicker({ label, value, categories, onChange, disabled = false, error, allowNew = true }: {
  label: string; value: string; categories: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean; error?: string; allowNew?: boolean;
}) {
  const { colors } = useTheme(), tone = useTone();
  const [open, setOpen] = useState(false), [search, setSearch] = useState('');
  const shown = categories.filter(option => option.label.toLocaleLowerCase('uz').includes(search.trim().toLocaleLowerCase('uz')));
  const current = value === NEW_CATEGORY ? '+ Yangi kategoriya' : categories.find(option => option.value === value)?.label || 'Tanlang';
  const choose = (next: string) => { onChange(next); setOpen(false); setSearch(''); };
  return <>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label + ': ' + current} accessibilityHint={error ? safeDisplayText(error) : undefined} aria-invalid={Boolean(error)}
      disabled={disabled} onPress={() => setOpen(true)}
      style={[styles.pickerButton, { borderColor: error ? colors.danger : colors.border, backgroundColor: error ? colors.dangerSurface : colors.surface, opacity: disabled ? 0.6 : 1 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.pickerLabel, { color: colors.textSecondary }]}>{label}</Text>
        <Text numberOfLines={1} style={{ color: value ? colors.text : colors.textMuted, fontWeight: '600' }}>{current}</Text>
      </View>
      <Text style={{ color: colors.primaryAction, fontWeight: '700' }}>O‘zgartirish</Text>
    </TouchableOpacity>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 13 }}>{safeDisplayText(error)}</Text> : null}
    <BottomSheet visible={open} title={label} onClose={() => setOpen(false)}>
      {allowNew ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Yangi kategoriya yaratish" onPress={() => choose(NEW_CATEGORY)}
        style={[styles.option, styles.newOption, { borderColor: tone.edge, backgroundColor: tone.tint }]}>
        <Plus size={18} color={colors.primaryAction} /><Text style={{ color: colors.primaryAction, fontWeight: '700' }}>Yangi kategoriya yaratish</Text>
      </TouchableOpacity> : null}
      {categories.length > 6 ? <Input label="Kategoriyani qidirish" value={search} onChangeText={setSearch} /> : null}
      <FlatList data={shown} keyExtractor={option => option.value} style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Text style={{ color: colors.textSecondary, padding: 12 }}>{categories.length ? 'Bunday kategoriya yo‘q.' : 'Bu valyutada kategoriya hali yo‘q: yangisini yarating.'}</Text>}
        renderItem={({ item }) => <TouchableOpacity accessibilityRole="radio" accessibilityLabel={item.label} accessibilityState={{ checked: item.value === value }} onPress={() => choose(item.value)}
          style={[styles.option, { borderBottomColor: colors.borderSubtle }]}>
          <Text style={{ flex: 1, color: colors.text, fontWeight: item.value === value ? '700' : '500' }}>{item.label}</Text>
          {item.value === value ? <Check size={18} color={colors.primaryAction} /> : null}
        </TouchableOpacity>} />
    </BottomSheet>
  </>;
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '600' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepButton: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepField: { flex: 1, minWidth: 0, height: 44, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 6 },
  stepInput: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '700', textAlign: 'center', paddingVertical: 0 },
  stepUnit: { fontSize: 13, fontWeight: '600', flexShrink: 0 },
  shops: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shop: { flexGrow: 1, flexBasis: 140, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  shopIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  shopName: { flex: 1, minWidth: 0, fontSize: 15, fontWeight: '700' },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, paddingLeft: 12, paddingRight: 4, minHeight: 48 },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 10, fontSize: 15 },
  searchIcon: { padding: 8 },
  scan: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  results: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  resultsHeading: { fontSize: 11, fontWeight: '700', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: 1 },
  more: { fontSize: 12, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' },
  pickerButton: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  pickerLabel: { fontSize: 12, fontWeight: '600' },
  option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, borderBottomWidth: 1 },
  newOption: { borderWidth: 1, borderRadius: 12, marginBottom: 8, paddingHorizontal: 12 },
});
