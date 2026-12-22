import { BarcodeScanner } from '../scanner/BarcodeScanner';
import { ProductMark } from '../../components/ui/ProductMark';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { catalogPhoto } from './model';
import { useLocalSearchParams, router } from 'expo-router';
import { useFeedback } from '../../hooks/useFeedback';
import { useDebounced, usePagedResource } from '../../hooks/usePagedResource';
import { ListState } from '../../components/ui/ListState';
import { usePermissions } from '../auth/usePermissions';
import React, { useState } from 'react';
import { FlatList, Image, RefreshControl, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { Archive, ArrowLeftRight, Barcode, FolderTree, PackagePlus, Plus, Scan, Search, X } from 'lucide-react-native';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { Button } from '../../components/ui/Button';
import { Toast } from '../../components/ui/Toast';
import { useCart } from '../cart/CartContext';
import { useTheme } from '../../theme/ThemeContext';
import { radius, spacing, typography } from '../../theme/tokens';




import { parseVariant, priceFor, priceLabel, scaleQuantityOf, variantPrices, variantToCart, type CatalogVariant } from './model';
import { showQuantity } from '../../domain/quantity';
import { isLowStock, lowStockText } from '../inventory/lowStock';
import { failureDetails } from '../../api/errors';
import { CurrencySheet } from './CurrencySheet';
import { currencyName } from './CurrencyConversionPanel';

export const CatalogScreen: React.FC = () => {
  const navigation = useNavigation();
  const { colors, isDark } = useTheme();
  const { addItem, ready, partner, wholesale2 } = useCart();
  const { can } = usePermissions();
  const mode = { partner, wholesale2 };

  const [search, setSearch] = useState('');
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const searchFocus = useFieldFocus();
  const { message: toastMessage, type: toastType, show: setToastMessage } = useFeedback();
  const params = useLocalSearchParams<{ categoryId?: string; categoryName?: string; scan?: string }>();
  const categoryId = /^\d+$/.test(params.categoryId || '') ? params.categoryId : '';
  const [scanning, setScanning] = useState(false);
  const closeScanner = () => { setScanning(false); router.setParams({ scan: '' }); };
  const [archived, setArchived] = useState(false);
  const [exactBarcode, setExactBarcode] = useState(false);
  const query = useDebounced(search.trim());
  const catalog = usePagedResource<CatalogVariant>('/catalog/variants/?' + (exactBarcode ? 'barcode=' : 'search=') + encodeURIComponent(query) + (categoryId ? '&category=' + categoryId : '') + (archived ? '&archived=true' : ''), parseVariant);

  const handleAddToCart = (product: CatalogVariant) => {
    if (archived || product.is_active === false) return;
    if (!can('sales.add_sale')) { setToastMessage('Savdo uchun vakolat berilmagan.'); return; }
    if (!ready) { setToastMessage('Savat yuklanishini kuting yoki qoralamani qayta tiklang.'); return; }
    // A scale's code carries the weight (F-07): it goes into the cart as the quantity.
    const weight = scaleQuantityOf(product);
    try { addItem({ ...variantToCart(product, mode), quantity: weight ?? 1 }); }
    catch (error) { setToastMessage(failureDetails(error).message, 'error'); return; }
    setToastMessage(weight ? `"${product.product_name}" ${weight} kg savatga qo'shildi` : `"${product.product_name}" savatga qo'shildi`, 'success');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader onOpenDrawer={() => navigation.openDrawer()} />

      <Toast
        type={toastType}
        visible={Boolean(toastMessage)}
        message={toastMessage || ''}
        onDismiss={() => setToastMessage(null)}
      />

      {/* Search & Scan Header */}
      <View style={styles.searchSection}>
        <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.border }, searchFocus.ring]}>
          <Search size={18} color={colors.textMuted} />
          <TextInput
            accessibilityLabel="Tovar qidirish"
            placeholder="Nom yoki shtrix-kod bo'yicha qidirish..."
            placeholderTextColor={colors.textMuted}
            value={search}
            onChangeText={setSearch}
            onFocus={searchFocus.onFocus}
            onBlur={searchFocus.onBlur}
            style={[styles.searchInput, { color: colors.text }, noOutline]}
          />
          {search ? (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tovar qidiruvini tozalash" onPress={() => setSearch('')} style={styles.searchClearBtn}>
              <X size={16} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Kameradan skanerlash"
            onPress={() => setScanning(true)}
            style={[styles.scanIconBtn, { backgroundColor: colors.surfaceSecondary }]}
          >
            <Scan size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* Action & Filter Chips: they wrap, so none hides past the screen edge. */}
        <View testID="catalog-chips" style={[styles.chipsContainer, styles.chipsScroll]}>
          {can('catalog.add_product') ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Yangi mahsulot"
              onPress={() => navigation.navigate('NewProduct')}
              style={[styles.chip, { backgroundColor: colors.primaryAction, borderColor: colors.primaryAction }]}
            >
              <Plus size={14} color={colors.primaryActionText} />
              <Text style={[styles.chipText, { color: colors.primaryActionText, fontWeight: '600' }]}>
                Yangi mahsulot
              </Text>
            </TouchableOpacity>
          ) : null}

          {/* Goods in: the intake opens on the Ombor page. */}
          {can('inventory.add_stock_intake') && can('inventory.view_stock') ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Omborga kirim"
              onPress={() => navigation.navigate('Inventory', { action: 'kirim' })}
              style={[styles.chip, { backgroundColor: colors.surface, borderColor: colors.primaryAction }]}
            >
              <PackagePlus size={14} color={colors.primaryAction} />
              <Text style={[styles.chipText, { color: colors.primaryAction, fontWeight: '700' }]}>Kirim</Text>
            </TouchableOpacity>
          ) : null}

          {/* A whole main category's prices go to dollars (or back) at a rate: its own permission (v2.2.0). */}
          {can('catalog.convert_currency') ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Dollarga o‘tkazish"
              onPress={() => setCurrencyOpen(true)}
              style={[styles.chip, { backgroundColor: colors.surface, borderColor: colors.primaryAction }]}
            >
              <ArrowLeftRight size={14} color={colors.primaryAction} />
              <Text style={[styles.chipText, { color: colors.primaryAction, fontWeight: '700' }]}>Dollarga o‘tkazish</Text>
            </TouchableOpacity>
          ) : null}

          {can('catalog.view_category') ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={categoryId ? (params.categoryName || 'Kategoriya') + ': filtrni tozalash' : 'Kategoriyalar'}
              onPress={() => {
                if (categoryId) {
                  router.setParams({ categoryId: '', categoryName: '' });
                } else {
                  navigation.navigate('Categories');
                }
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: categoryId ? colors.primaryActionBg : colors.surface,
                  borderColor: categoryId ? colors.primaryActionBg : colors.border,
                },
              ]}
            >
              <FolderTree size={14} color={categoryId ? colors.primaryActionText : colors.textSecondary} />
              <Text
                style={[
                  styles.chipText,
                  { color: categoryId ? colors.primaryActionText : colors.text, fontWeight: categoryId ? '600' : '500' },
                ]}
              >
                {categoryId ? (params.categoryName || 'Kategoriya') + ': filtrni tozalash' : 'Kategoriyalar'}
              </Text>
              {categoryId ? <X size={12} color={colors.primaryActionText} /> : null}
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={exactBarcode ? "Aniq shtrix-kod: yoqilgan" : "Aniq shtrix-kod bo‘yicha"}
            onPress={() => setExactBarcode(value => !value)}
            style={[
              styles.chip,
              {
                backgroundColor: exactBarcode ? colors.primaryActionBg : colors.surface,
                borderColor: exactBarcode ? colors.primaryActionBg : colors.border,
              },
            ]}
          >
            <Barcode size={14} color={exactBarcode ? colors.primaryActionText : colors.textSecondary} />
            <Text
              style={[
                styles.chipText,
                { color: exactBarcode ? colors.primaryActionText : colors.text, fontWeight: exactBarcode ? '600' : '500' },
              ]}
            >
              {exactBarcode ? "Aniq shtrix-kod: yoqilgan" : "Aniq shtrix-kod bo‘yicha"}
            </Text>
          </TouchableOpacity>

          {can('catalog.archive_product') ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={archived ? 'Faol tovarlarni ko‘rish' : 'Arxivlangan tovarlar'}
              onPress={() => setArchived(value => !value)}
              style={[
                styles.chip,
                {
                  backgroundColor: archived ? (isDark ? '#3B1515' : '#FEE2E2') : colors.surface,
                  borderColor: archived ? colors.danger : colors.border,
                },
              ]}
            >
              <Archive size={14} color={archived ? colors.danger : colors.textSecondary} />
              <Text
                style={[
                  styles.chipText,
                  { color: archived ? colors.danger : colors.text, fontWeight: archived ? '600' : '500' },
                ]}
              >
                {archived ? 'Faol tovarlarni ko‘rish' : 'Arxivlangan tovarlar'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {currencyOpen ? <CurrencySheet onClose={() => setCurrencyOpen(false)} onDone={done => {
        setCurrencyOpen(false);
        setToastMessage(`«${done.category.name}»: ${done.variants} ta tovar ${currencyName(done.to).toLowerCase()}ga o‘tkazildi`, 'success');
        void catalog.reload();
      }} /> : null}
      {(scanning || params.scan === '1') ? <BarcodeScanner onClose={closeScanner} onCode={code => { setSearch(code); setExactBarcode(true); setArchived(false); router.setParams({ categoryId: '', categoryName: '' }); }} /> : null}
      {/* Products List */}
      <FlatList keyboardShouldPersistTaps="handled"
        data={catalog.rows}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={catalog.loading} onRefresh={catalog.reload} />}
        onEndReached={() => { void catalog.loadMore(); }}
        onEndReachedThreshold={0.3}
        ListEmptyComponent={<ListState loading={catalog.loading} error={catalog.error} empty emptyLabel={exactBarcode && query ? 'Bu shtrix-kod bo‘yicha tovar topilmadi. Kodni tekshiring yoki nomidan qidiring.' : 'Tovar topilmadi'} onRetry={catalog.retry} />}
        ListFooterComponent={catalog.rows.length ? <><ListState loading={catalog.loadingMore} error={catalog.error} onRetry={catalog.retry} />{catalog.hasMore && !catalog.error && <Button title="Yana yuklash" variant="secondary" onPress={() => { void catalog.loadMore(); }} />}</> : undefined}
        renderItem={({ item }) => (
          <View
            style={[
              styles.productCard,
              {
                backgroundColor: isLowStock(item, item.stock_quantity) ? colors.dangerSurface : colors.surface,
                borderColor: isLowStock(item, item.stock_quantity) ? colors.danger : colors.borderSubtle,
              },
            ]}
          >
            {catalogPhoto(item)
              ? <Image source={{ uri: catalogPhoto(item)! }} style={styles.thumbBox} accessibilityIgnoresInvertColors />
              : <ProductMark name={item.product_name} style={styles.thumbBox} />}

            <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.product_name + ': batafsil'} onPress={() => navigation.navigate('Product', { id: String(item.product) })} style={styles.productInfo}>
              <Text style={[styles.productName, { color: colors.text }]} numberOfLines={1}>{item.product_name}</Text>
              <Text style={[styles.productSubtext, { color: Number(item.stock_quantity) > 0 ? colors.textSecondary : colors.danger }]}>
                {item.unit} • Qoldiq: {showQuantity(item.stock_quantity)}
              </Text>
              {isLowStock(item, item.stock_quantity) ? <Text style={[styles.productSubtext, { color: colors.danger, fontWeight: '600' }]}>{lowStockText(item)}</Text> : null}
              {/* Only the price the sale uses: the sale price, or the Ombor box's wholesale price. */}
              <Text style={[styles.priceTag, { color: partner ? colors.success : colors.text }]}>
                {partner ? priceLabel(variantPrices(item), mode) + ': ' : ''}{priceFor(variantPrices(item), mode).toLocaleString('ru-RU')} {item.currency === 'UZS' ? 'so‘m' : item.currency}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button"
              disabled={archived || item.is_active === false || !ready || !can('sales.add_sale')}
              accessibilityLabel={item.product_name + ': savatga qo‘shish'}
              onPress={() => handleAddToCart(item)}
              style={[
                styles.addBtn,
                {
                  backgroundColor: (archived || item.is_active === false || !ready || !can('sales.add_sale'))
                    ? colors.border
                    : colors.primaryAction,
                },
              ]}
            >
              <Plus size={18} color={(archived || item.is_active === false || !ready || !can('sales.add_sale')) ? colors.textMuted : colors.primaryActionText} />
            </TouchableOpacity>
          </View>
        )}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  searchSection: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    gap: spacing.sm,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.md,
    paddingRight: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    height: 44,
  },
  searchInput: {
    flex: 1,
    marginLeft: spacing.sm,
    fontSize: typography.size.sm,
    paddingVertical: 0,
  },
  searchClearBtn: {
    padding: spacing.xs,
    marginRight: 4,
  },
  scanIconBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipsScroll: {
    marginTop: 2,
    marginBottom: 4,
  },
  chipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: 'transparent',
    minHeight: 32,
  },
  chipText: {
    fontSize: typography.size.xs + 1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
  },
  productCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.sm,
  },
  thumbBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  productInfo: {
    flex: 1,
  },
  productName: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.semibold,
  },
  productSubtext: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  priceTag: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.bold,
    marginTop: 4,
  },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.md,
  },
});
