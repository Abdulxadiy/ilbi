import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ArrowLeft, ChevronRight, Folder } from 'lucide-react-native';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { ListState } from '../../components/ui/ListState';
import { useApiResource } from '../../hooks/useApiResource';
import { usePagedResource } from '../../hooks/usePagedResource';
import { useTheme } from '../../theme/ThemeContext';
import { useTone } from '../../theme/tone';
import { parseStoreSettings } from '../settings/storeModel';
import { parseCategory, type Category } from './categories';
import { CurrencyConversionPanel, currencyName, type ConversionDone } from './CurrencyConversionPanel';

/** "So‘mda" / "dollarda": where a category's prices are now. */
const inCurrency = (currency: string) => currencyName(currency).toLowerCase() + 'da';
/** "Dollarga" / "So‘mga": where it can go. */
export const towards = (currency: string) => (currency === 'USD' ? 'So‘m' : 'Dollar') + 'ga';

/**
 * Prices change currency a whole main category at a time (with its sub-categories), at a rate the
 * owner writes. Opened from Tovar ("Dollarga o‘tkazish") or straight on one category from its menu.
 */
export function CurrencySheet({ initial = null, onClose, onDone }: { initial?: Category | null; onClose: () => void; onDone: (done: ConversionDone) => void }) {
  const { colors } = useTheme(), tone = useTone();
  const [chosen, setChosen] = useState<Category | null>(initial);
  const roots = usePagedResource(chosen ? null : '/catalog/categories/?parent=null', parseCategory);
  // The shop's own dollar rate, one tap away; without it the owner just types the rate.
  const store = useApiResource('/tenants/current/', parseStoreSettings);
  const shopRate = store.data?.effectiveUsdRate ?? null;
  return <BottomSheet visible scrollable title={chosen ? chosen.name : 'Valyutani almashtirish'} onClose={onClose}>
    {chosen ? <View style={styles.body}>
      {initial ? null : <TouchableOpacity accessibilityRole="button" onPress={() => setChosen(null)} style={styles.back} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <ArrowLeft size={16} color={colors.primaryAction} />
        <Text style={[styles.backText, { color: colors.primaryAction }]}>Boshqa kategoriya</Text>
      </TouchableOpacity>}
      <CurrencyConversionPanel category={chosen} shopRate={shopRate} onDone={onDone} />
    </View> : <View style={styles.body}>
      <Text style={[styles.lead, { color: colors.textSecondary }]}>Narx valyutasi kategoriya bo‘yicha o‘zgaradi. Asosiy kategoriyani tanlang: ichki kategoriyalari ham birga o‘tadi.</Text>
      {roots.rows.map(category => <TouchableOpacity key={category.id} accessibilityRole="button" accessibilityLabel={`${category.name}: ${towards(category.currency).toLowerCase()} o‘tkazish`}
        activeOpacity={0.8} onPress={() => setChosen(category)} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={[styles.tile, { backgroundColor: tone.tint }]}><Folder size={20} color={colors.primaryAction} /></View>
        <View style={styles.copy}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>{category.name}</Text>
          <Text style={[styles.now, { color: colors.textSecondary }]}>Hozir: {inCurrency(category.currency)}</Text>
        </View>
        <View style={[styles.go, { backgroundColor: tone.tint }]}>
          <Text style={[styles.goText, { color: colors.primaryAction }]}>{towards(category.currency)}</Text>
          <ChevronRight size={16} color={colors.primaryAction} />
        </View>
      </TouchableOpacity>)}
      <ListState loading={roots.loading || roots.loadingMore} error={roots.error} empty={!roots.loading && !roots.error && roots.rows.length === 0} onRetry={roots.retry} emptyLabel="Kategoriya yo‘q. Avval «Kategoriyalar»da qo‘shing." />
      {roots.hasMore && !roots.error ? <TouchableOpacity accessibilityRole="button" onPress={() => { void roots.loadMore(); }} style={styles.more}>
        <Text style={[styles.backText, { color: colors.primaryAction }]}>Yana kategoriyalar</Text>
      </TouchableOpacity> : null}
    </View>}
  </BottomSheet>;
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  lead: { fontSize: 14, lineHeight: 20 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  backText: { fontSize: 14, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12 },
  tile: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '700' },
  now: { fontSize: 13, marginTop: 2 },
  go: { flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 999, paddingLeft: 12, paddingRight: 8, paddingVertical: 7 },
  goText: { fontSize: 13, fontWeight: '800' },
  more: { alignSelf: 'center', paddingVertical: 8 },
});
