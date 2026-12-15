import { useFeedback } from '../../hooks/useFeedback';
import { ProductMark } from '../../components/ui/ProductMark';
import { formatQuantity, parseQuantity } from '../../domain/quantity';
import { taxLine } from '../../domain/tax';
import { tryMoney } from '../../domain/money';
import { isDesignPreview } from '../../dev/preview';
import React, { createContext, useContext, useState } from 'react';
import { FlatList, Image, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View, type FlatListProps } from 'react-native';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { Barcode, Gift, Info, MoreVertical, Pencil, Percent, Plus, Scan, ShoppingBag, Trash2, User as UserIcon, X } from 'lucide-react-native';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { Button } from '../../components/ui/Button';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Toast } from '../../components/ui/Toast';
import { CartItem, useCart } from './CartContext';
import { request } from '../../api/client';
import { variantToCart, type CatalogVariant } from '../catalog/model';
import { useTheme } from '../../theme/ThemeContext';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { radius, spacing, typography } from '../../theme/tokens';
import { CustomerPickerSheet } from '../checkout/CustomerPickerSheet';
import { failureDetails } from '../../api/errors';
import { cartPlanLines, formatPercent, lineLabel, planCart, type DiscountRequest } from './discounts';
import { DiscountSheet, type DiscountTarget } from './DiscountSheet';
import { useDiscountPolicy } from './useDiscountPolicy';
import { lineLabels, quoteLines, quoteOffs } from './promotions';
import { usePromotionQuote } from './usePromotionQuote';
import { cartCurrency, currencySign, currencyWord } from './currency';
import { QuickAdd } from './QuickAdd';

// The row whose action menu is open is drawn above the rows after it, so its menu (four actions
// since F-03) is not covered by the next row and every action can be pressed.
const OpenMenuRow = createContext<number | null>(null);
type CellProps = React.ComponentProps<NonNullable<FlatListProps<CartItem>['CellRendererComponent']>>;
function CartCell({ item, style, children, onLayout, onFocusCapture }: CellProps) {
  const open = useContext(OpenMenuRow) === item.variantId;
  return <View onLayout={onLayout} onFocusCapture={onFocusCapture} style={[style, open ? { zIndex: 2, elevation: 5 } : null]}>{children}</View>;
}

export const CartScreen: React.FC = () => {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const {
    partner, setPartner,
    items,
    customer,
    totalQuantity,
    totalTypes,
    totalAmount,
    addItem,
    updateItemPrice,
    updateQuantity,
    removeItem,
    discardCart,
    setCustomer,
    setItemDiscount,
    receiptDiscount,
    setReceiptDiscount,
    loadCanonicalFixture,
  } = useCart();

  const [quantityItem, setQuantityItem] = useState<CartItem | null>(null);
  const [quantityText, setQuantityText] = useState('');
  const [quantityError, setQuantityError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingItem, setEditingItem] = useState<CartItem | null>(null);
  const [editedPriceStr, setEditedPriceStr] = useState('');
  const [priceError, setPriceError] = useState('');
  const quantityFocus = useFieldFocus({ error: Boolean(quantityError) }), priceFocus = useFieldFocus({ error: Boolean(priceError) });
  const { message: toastMessage, type: toastType, show: setToastMessage } = useFeedback();
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [activeItemMenu, setActiveItemMenu] = useState<number | null>(null);

  // Discounts (F-03): counted like the server; the limit is the shop's, the owner has none.
  const policy = useDiscountPolicy();
  const [discountFor, setDiscountFor] = useState<{ variantId: number | null; target: DiscountTarget } | null>(null);
  // Promotions (F-11): the server says what the cart gets. The till asks only while one runs,
  // and never for a partner or B2B sale, where the price is agreed between the shops.
  const promotionsOn = policy.promotionsRunning > 0 && !partner && !customer?.targetTenantId && cartCurrency(items) === 'UZS';
  const promotion = usePromotionQuote(items, promotionsOn);
  const promoOffs = quoteOffs(promotion.shown);
  const promoLines = quoteLines(promotion.shown);
  const plan = planCart(cartPlanLines(items, null, promoOffs), receiptDiscount, {}, policy.limit);
  const promotionAmount = Math.round([...plan.lines.values()].reduce((sum, line) => sum + (line.full - line.gross), 0) * 100) / 100;
  const deductionsLabel = promotionAmount > 0 && plan.saved.amount > 0
    ? 'Aksiya va chegirmasiz' : promotionAmount > 0 ? 'Aksiyasiz' : 'Chegirmasiz';
  // A promotion's suggestion (F-11): add the units that make the gift, or the gift itself. A gift
  // that is not in the cart yet is looked up in the catalog first.
  const addHintedUnits = async (hint: { variant: number | null; quantity: number | null }) => {
    if (!hint.variant || !hint.quantity) return;
    const line = items.find(item => item.variantId === hint.variant);
    if (line) { updateQuantity(line.variantId, Math.round((line.quantity + hint.quantity) * 1000) / 1000); return; }
    try {
      const raw = await request('/catalog/variants/?ids=' + hint.variant);
      const rows = (Array.isArray(raw) ? raw : raw?.results) as unknown[] | undefined;
      const found = (rows || []).map(row => row as CatalogVariant).find(row => Number(row?.id) === hint.variant);
      if (!found) { setToastMessage('Sovg‘a tovar katalogda topilmadi yoki arxivda.', 'error'); return; }
      addItem({ ...variantToCart(found, partner), quantity: hint.quantity });
    } catch (error) {
      setToastMessage(failureDetails(error).message || 'Sovg‘a tovarni topib bo‘lmadi.', 'error');
    }
  };
  const previewDiscount = (draft: DiscountRequest | null) => {
    const variantId = discountFor?.variantId ?? null;
    const next = variantId === null
      ? planCart(cartPlanLines(items, null, promoOffs), draft, {}, policy.limit)
      : planCart(cartPlanLines(items, { variantId, discount: draft }, promoOffs), receiptDiscount, {}, policy.limit);
    const saved = variantId === null ? next.saved.receipt : next.lines.get(variantId)?.saved.line ?? 0;
    return { saved, total: next.total, problem: next.problem?.message ?? null };
  };
  const openLineDiscount = (item: CartItem) => {
    setActiveItemMenu(null);
    setDiscountFor({ variantId: item.variantId, target: { title: 'Tovar chegirmasi', label: lineLabel(item.productName, item.variantName), current: item.discount ?? null } });
  };
  const openReceiptDiscount = () => setDiscountFor({ variantId: null, target: { title: 'Chek chegirmasi', label: 'Butun chekka: tovarlar o‘rtasida summasiga qarab bo‘linadi.', current: receiptDiscount } });
  const applyDiscount = (discount: DiscountRequest | null) => {
    if (!discountFor) return;
    if (discountFor.variantId === null) setReceiptDiscount(discount);
    else setItemDiscount(discountFor.variantId, discount);
    setDiscountFor(null);
    setToastMessage(discount ? 'Chegirma qo‘llandi' : 'Chegirma olib tashlandi', 'success');
  };
  const money = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const sign = currencySign(cartCurrency(items));

  // Open price edit sheet
  const handleOpenPriceSheet = (item: CartItem) => {
    setPriceError('');
    setEditingItem(item);
    setEditedPriceStr(String(item.unitPrice));
  };

  // Apply new customer unit price
  const handleApplyPrice = () => {
    if (!editingItem) return;
    const parsed = tryMoney(editedPriceStr);
    if (parsed === null || parsed <= 0) { setPriceError('Dona narxini 0 dan katta summa sifatida kiriting.'); return; }
    updateItemPrice(editingItem.variantId, parsed);
    setToastMessage('Narx yangilandi', 'success');
    setEditingItem(null);
  };

  const previewPrice = tryMoney(editedPriceStr) ?? 0;
  const previewTotal = editingItem ? Math.round(editingItem.quantity * previewPrice * 100) / 100 : 0;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        onOpenDrawer={() => navigation.openDrawer()}
        rightAction={
          <TouchableOpacity accessibilityRole="button"
            accessibilityLabel="Tovar qo‘shish"
            onPress={() => navigation.navigate('Tovar')}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.headerActionBtn}
          >
            <Barcode size={22} color={colors.text} />
          </TouchableOpacity>
        }
      />

      <BottomSheet visible={confirmClear} onClose={() => setConfirmClear(false)} title="Savatni tozalash">
        <Text style={{ color: colors.text, marginBottom: 16 }}>{totalTypes} tur tovar va to‘lov qoralamasi tozalanadi. To‘lovsiz tozalangan savat do‘kon jurnaliga yoziladi. Natijasi noma’lum yuborilgan amallar jurnalda saqlanadi.</Text>
        <Button title="Savatni saqlab qolish" variant="secondary" onPress={() => setConfirmClear(false)} />
        <Button title="Ha, savatni tozalash" variant="danger" onPress={() => { discardCart(); setConfirmClear(false); }} style={{ marginTop: 12 }} />
      </BottomSheet>
      <BottomSheet scrollable visible={Boolean(quantityItem)} onClose={() => setQuantityItem(null)} title="Miqdorni o‘zgartirish">
        <Text style={{ color: colors.text, marginBottom: 10 }}>{quantityItem?.productName} · {quantityItem?.unit}</Text>
        <TextInput accessibilityLabel="Yangi miqdor" value={quantityText} aria-invalid={Boolean(quantityError)} onChangeText={value => { setQuantityText(value); setQuantityError(''); }} keyboardType="decimal-pad" onFocus={quantityFocus.onFocus} onBlur={quantityFocus.onBlur} style={[{ color: colors.text, backgroundColor: quantityError ? colors.dangerSurface : colors.surface, borderColor: quantityError ? colors.danger : colors.border, borderWidth: 1, borderRadius: 10, padding: 14, fontSize: 20 }, noOutline, quantityFocus.ring]} />
        {quantityError ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{quantityError}</Text> : null}
        <Text style={{ color: colors.textSecondary, marginVertical: 10 }}>Masalan: 0,125 kg. Ko‘pi bilan 3 kasr xonasi.</Text>
        <Button title="Miqdorni qo‘llash" onPress={() => { try { if (quantityItem) updateQuantity(quantityItem.variantId, parseQuantity(quantityText)); setQuantityItem(null); } catch (error) { setQuantityError(failureDetails(error).message); } }} />
      </BottomSheet>
      {/* Toast Notification */}
      <Toast
        type={toastType}
        visible={Boolean(toastMessage)}
        message={toastMessage || ''}
        onDismiss={() => setToastMessage(null)}
      />

      {/* Cart Title & Stats Row */}
      <View style={styles.topInfoBar}>
        <View>
          <Text style={[styles.title, { color: colors.text }]}>Savat</Text>
          <Text style={[styles.subStats, { color: colors.textSecondary }]}>
            {totalTypes} tur • {totalQuantity} dona
          </Text>
        </View>

        <TouchableOpacity accessibilityRole="button"
          onPress={() => setConfirmClear(true)}
          disabled={items.length === 0}
          style={[styles.clearBtn, items.length === 0 && { opacity: 0.4 }]}
        >
          <Trash2 size={16} color={colors.danger} />
          <Text style={[styles.clearText, { color: colors.danger }]}>Tozalash</Text>
        </TouchableOpacity>
      </View>

      {/* Customer & Wholesale Controls */}
      <View style={[styles.controlsCard, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}>
        <TouchableOpacity accessibilityRole="button"
          onPress={() => setShowCustomerPicker(true)}
          activeOpacity={0.7}
          style={styles.customerRow}
        >
          <View style={[styles.customerAvatar, { backgroundColor: colors.surfaceSecondary }]}>
            <UserIcon size={16} color={colors.textSecondary} />
          </View>
          <View style={styles.customerInfoCol}>
            <Text style={[styles.customerMicroLabel, { color: colors.textSecondary }]}>Mijoz</Text>
            <Text
              style={[
                styles.customerName,
                { color: customer ? colors.text : colors.textMuted },
              ]}
              numberOfLines={1}
            >
              {customer ? customer.name : 'Mijoz tanlash'}
            </Text>
            {customer?.targetTenantId ? <Text style={{ color: colors.textSecondary, fontSize: 12 }}>B2B: {customer.targetTenantName || 'Bog‘langan do‘kon'}</Text> : null}
          </View>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </TouchableOpacity>

        <View style={[styles.controlDivider, { backgroundColor: colors.borderSubtle }]} />

        <View style={styles.wholesaleRow}>
          <View style={styles.wholesaleInfo}>
            <Text style={[styles.wholesaleTitle, { color: colors.text }]}>Ulgurji narxlar</Text>
            <Text style={[styles.wholesaleSubtext, { color: colors.textSecondary }]}>Ulgurji tarif bo‘yicha hisoblash</Text>
          </View>
          <Switch
            accessibilityLabel="Ulgurji narxlar"
            value={partner || false}
            onValueChange={value => {
              try { setPartner(value); }
              catch (error) { setToastMessage(failureDetails(error).message, 'error'); }
            }}
          />
        </View>
      </View>

      {/* Goods are added right here: best sellers, search, scanner. */}
      <QuickAdd onMessage={setToastMessage} />

      {items.length === 0 ? (
        /* Empty Cart State (Board 27C) */
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.emptyContainer} showsVerticalScrollIndicator={false}>
          <View style={[styles.emptyBasketWrapper, { backgroundColor: colors.surfaceSecondary }]}>
            <ShoppingBag size={44} color={colors.textMuted} />
          </View>
          <Text style={[styles.emptyTitle, { color: colors.text }]}>Savat hozircha bo&#39;sh</Text>
          <Text style={[styles.emptySubtext, { color: colors.textSecondary }]}>
            Tovar qidiring yoki shtrix-kodini skanerlang
          </Text>

          <Button
            title="Tovar qo'shish"
            icon={<Plus size={18} color={colors.primaryActionText} />}
            fullWidth
            accessibilityLabel="Tovar qo‘shish"
            onPress={() => navigation.navigate('Tovar')}
            style={styles.emptyAddBtn}
          />

          <Button
            title="Skanerlash"
            variant="secondary"
            icon={<Scan size={18} color={colors.text} />}
            fullWidth
            accessibilityLabel="Shtrix-kod skanerlash"
            onPress={() => navigation.navigate('Tovar', { scan: '1' })}
            style={styles.emptyScanBtn}
          />

          {isDesignPreview && <TouchableOpacity accessibilityRole="button" onPress={loadCanonicalFixture} style={styles.loadFixtureBtn}>
            <Text style={[styles.loadFixtureText, { color: colors.textSecondary }]}>
              + 10 ta kanonik tovarlarni yuklash (Test ma&#39;lumot)
            </Text>
          </TouchableOpacity>}
        </ScrollView>
      ) : (
        /* Compact Cart Table (Board 22A & 22C) */
        <View style={styles.cartContent}>
          {/* Table Headers */}
          <View style={[styles.tableHeaderRow, { borderBottomColor: colors.borderSubtle }]}>
            <Text style={[styles.tableColHeader, styles.colProduct, { color: colors.textSecondary }]}>
              Tovar
            </Text>
            <Text style={[styles.tableColHeader, styles.colPrice, { color: colors.textSecondary }]}>
              Dona narxi
            </Text>
            <Text style={[styles.tableColHeader, styles.colQty, { color: colors.textSecondary }]}>
              Soni
            </Text>
            <Text style={[styles.tableColHeader, styles.colTotal, { color: colors.textSecondary }]}>
              Jami
            </Text>
            <View style={styles.colAction} />
          </View>

          {/* Items FlatList with 24-28pt thumbnails */}
          <OpenMenuRow.Provider value={activeItemMenu}>
          <FlatList keyboardShouldPersistTaps="handled"
            data={items}
            keyExtractor={(item) => String(item.variantId)}
            contentContainerStyle={styles.listContent}
            CellRendererComponent={CartCell}
            renderItem={({ item }) => (
              <View style={[styles.cartRow, { borderBottomColor: colors.borderSubtle }]}>
                {/* Product thumbnail & Name */}
                <View style={[styles.productCell, styles.colProduct]}>
                  {item.imageUrl
                    ? <View style={[styles.thumbBox, { backgroundColor: colors.surfaceSecondary }]}><Image source={{ uri: item.imageUrl }} style={{ width: 26, height: 26, borderRadius: 4 }} /></View>
                    : <ProductMark name={item.productName} style={styles.thumbBox} fontSize={10} />}
                  <View style={styles.productTextWrapper}>
                    <Text style={[styles.productName, { color: colors.text }]} numberOfLines={1}>
                      {item.productName}
                    </Text>
                    <Text style={[styles.productUnit, { color: colors.textSecondary }]}>
                      {item.unit}
                    </Text>
                    {promoLines.has(item.variantId) ? (
                      <Text testID={'line-promotion-' + item.variantId} style={[styles.productUnit, { color: colors.success, fontWeight: '700' }]}>
                        {lineLabels(promoLines.get(item.variantId)).join('; ')}
                      </Text>
                    ) : null}
                    {(plan.lines.get(item.variantId)?.saved.line ?? 0) > 0 ? (
                      <Text testID={'line-discount-' + item.variantId} style={[styles.productUnit, { color: colors.success, fontWeight: '700' }]}>
                        {item.discount?.kind === 'percent' ? 'Chegirma ' + formatPercent(item.discount.value) + '%' : 'Chegirma'}: −{money(plan.lines.get(item.variantId)!.saved.line)}
                      </Text>
                    ) : null}
                  </View>
                </View>

                {/* Editable Unit Price Button (Board 22A) */}
                <View style={styles.colPrice}>
                  <TouchableOpacity accessibilityRole="button"
                    accessibilityLabel={item.productName + ': sotuv narxi'}
                    onPress={() => handleOpenPriceSheet(item)}
                    style={[
                      styles.priceEditBtn,
                      {
                        backgroundColor: colors.surfaceSecondary,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.priceText, { color: colors.text }]}>
                      {item.unitPrice.toLocaleString('ru-RU')}
                    </Text>
                    <Pencil size={11} color={colors.textSecondary} style={{ marginLeft: 3 }} />
                  </TouchableOpacity>
                </View>

                {/* Quantity */}
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.productName + ': miqdorni o‘zgartirish'} onPress={() => { setQuantityItem(item); setQuantityText(String(item.quantity)); setQuantityError(''); }} style={[styles.colQty, { minHeight: 44, justifyContent: 'center' }]}>
                  <Text style={[styles.qtyText, { color: colors.text }]}>
                    {formatQuantity(item.quantity)} ×
                  </Text>
                </TouchableOpacity>

                {/* Line Total */}
                <View style={styles.colTotal}>
                  <Text style={[styles.lineTotalText, { color: colors.text }]}>
                    {plan.lines.has(item.variantId)
                      ? money(plan.lines.get(item.variantId)!.gross - plan.lines.get(item.variantId)!.saved.line)
                      : (Number(taxLine(item.quantity, item.unitPrice, { is_vat_payer: false, vat_rate: '0.00', price_includes_vat: true }).totalMinor) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}
                  </Text>
                </View>

                {/* 3-dots Menu for Remove/Stepper */}
                <View style={styles.colAction}>
                  <TouchableOpacity accessibilityRole="button"
                    accessibilityLabel={item.productName + ': amallar'}
                    onPress={() =>
                      setActiveItemMenu(activeItemMenu === item.variantId ? null : item.variantId)
                    }
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <MoreVertical size={16} color={colors.textMuted} />
                  </TouchableOpacity>

                  {/* Context Stepper/Delete Menu */}
                  {activeItemMenu === item.variantId ? (
                    <View
                      style={[
                        styles.rowMenuPopup,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <TouchableOpacity accessibilityRole="button"
                        onPress={() => updateQuantity(item.variantId, item.quantity + 1)}
                        style={styles.menuAction}
                      >
                        <Text style={[styles.menuActionText, { color: colors.text }]}>+1 qo&#39;shish</Text>
                      </TouchableOpacity>
                      <TouchableOpacity accessibilityRole="button"
                        onPress={() => updateQuantity(item.variantId, item.quantity - 1)}
                        style={styles.menuAction}
                      >
                        <Text style={[styles.menuActionText, { color: colors.text }]}>-1 kamaytirish</Text>
                      </TouchableOpacity>
                      {policy.canDiscount || item.discount ? (
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.productName + ': chegirma'}
                          onPress={() => openLineDiscount(item)}
                          style={styles.menuAction}
                        >
                          <Text style={[styles.menuActionText, { color: colors.text }]}>Chegirma</Text>
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity accessibilityRole="button"
                        onPress={() => {
                          removeItem(item.variantId);
                          setActiveItemMenu(null);
                        }}
                        style={styles.menuAction}
                      >
                        <Text style={[styles.menuActionText, { color: colors.danger }]}>O&#39;chirish</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </View>
              </View>
            )}
          />
          </OpenMenuRow.Provider>
        </View>
      )}

      {/* Promotions (F-11): what one more unit would give, and the gift the cashier can add */}
      {items.length > 0 && promotion.shown.hints.length > 0 ? (
        <View testID="cart-promotion-hints" style={[styles.discountBar, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
          {promotion.shown.hints.map(hint => (
            <View key={hint.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Gift size={14} color={colors.success} />
              <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1 }}>{hint.text}</Text>
              {hint.add ? (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={'Aksiya: ' + hint.quantity + ' dona qo‘shish'}
                  onPress={() => addHintedUnits(hint)} style={[styles.receiptDiscountBtn, { borderColor: colors.success }]}>
                  <Text style={{ color: colors.success, fontSize: 13, fontWeight: '700' }}>Qo‘shish</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {/* Discounts on the receipt (F-03): the button, what came off, and why it cannot be given */}
      {items.length > 0 && (policy.canDiscount || receiptDiscount || plan.saved.amount > 0 || promotionAmount > 0 || plan.problem) ? (
        <View testID="cart-discounts" style={[styles.discountBar, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
          {policy.canDiscount || receiptDiscount ? (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Chek chegirmasi" onPress={openReceiptDiscount} style={[styles.receiptDiscountBtn, { borderColor: colors.border }]}>
              <Percent size={14} color={colors.textSecondary} />
              <Text style={{ color: colors.text, fontSize: 13 }}>
                {receiptDiscount ? 'Chek chegirmasi' + (receiptDiscount.kind === 'percent' ? ' ' + formatPercent(receiptDiscount.value) + '%' : '') + ': −' + money(plan.saved.receipt) : 'Chek chegirmasi'}
              </Text>
            </TouchableOpacity>
          ) : null}
          {plan.saved.amount > 0 || promotionAmount > 0 ? (
            <Text testID="cart-discount-summary" style={{ color: colors.textSecondary, fontSize: 13 }}>
              {deductionsLabel}: {money(Math.round((plan.totalBefore + promotionAmount) * 100) / 100)}
              {promotionAmount > 0 ? <Text style={{ color: colors.success, fontWeight: '700' }}> · Aksiyalar: −{money(promotionAmount)}</Text> : null}
              {plan.saved.amount > 0 ? <Text style={{ color: colors.success, fontWeight: '700' }}> · Chegirma: −{money(plan.saved.amount)}</Text> : null}
            </Text>
          ) : null}
          {promotion.failed ? (
            <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 12 }}>
              Aksiyalarni tekshirib bo‘lmadi: chek aksiyasiz hisoblanadi, server sotuvda yana tekshiradi.
            </Text>
          ) : null}
          {plan.problem ? <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 13 }}>Chegirmani tuzating: {plan.problem.message}</Text> : null}
          {policy.canDiscount && policy.limit !== null ? <Text style={{ color: colors.textMuted, fontSize: 12 }}>Sizga ruxsat: har bir tovarga ko‘pi bilan {formatPercent(policy.limit)}% chegirma.</Text> : null}
        </View>
      ) : null}

      {/* Sticky Bottom Total & Checkout Bar (Board 22A & 22C) */}
      <View
        style={[
          styles.stickyBottomBar,
          {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
          },
        ]}
      >
        <View style={styles.totalWrapper}>
          <Text style={[styles.totalLabel, { color: colors.textSecondary }]}>Jami:</Text>
          <Text testID="cart-total" style={[styles.totalAmountText, { color: colors.text }]}>
            {(items.length ? plan.total : totalAmount).toLocaleString('ru-RU')} {sign}
          </Text>
        </View>

        <Button
          title="To'lovga o'tish"
          icon={<ShoppingBag size={18} color={colors.primaryActionText} />}
          disabled={items.length === 0 || Boolean(plan.problem)}
          onPress={() => navigation.navigate('Checkout')}
          style={styles.checkoutBtn}
        />
      </View>

      {/* Customer Price Entry Sheet (Board 22B) */}
      <BottomSheet
        scrollable
        visible={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        title="Mijozga sotuv narxi"
      >
        {editingItem ? (
          <View style={styles.priceSheetContent}>
            {/* Product Header in Sheet */}
            <View style={styles.sheetProductHeader}>
              <ProductMark name={editingItem.productName} style={styles.sheetThumbBox} fontSize={14} />
              <View style={styles.sheetProductText}>
                <Text style={[styles.sheetProductName, { color: colors.text }]}>
                  {editingItem.productName}
                </Text>
                <Text style={[styles.sheetProductUnit, { color: colors.textSecondary }]}>
                  {editingItem.unit}
                </Text>
              </View>
            </View>

            {/* Price Input */}
            <Text style={[styles.sheetInputLabel, { color: colors.textSecondary }]}>
              Dona narxi
            </Text>
            <View
              style={[
                styles.sheetInputContainer,
                {
                  backgroundColor: priceError ? colors.dangerSurface : colors.surfaceSecondary,
                  borderColor: priceError ? colors.danger : colors.border,
                },
                priceFocus.ring,
              ]}
            >
              <TextInput
                accessibilityLabel="Yangi sotuv narxi"
                value={editedPriceStr}
                onChangeText={value => { setEditedPriceStr(value); setPriceError(''); }}
                aria-invalid={Boolean(priceError)}
                keyboardType="decimal-pad"
                onFocus={priceFocus.onFocus}
                onBlur={priceFocus.onBlur}
                style={[styles.sheetInputField, { color: colors.text }, noOutline]}
                autoFocus
              />
              {editedPriceStr ? (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Sotuv narxini tozalash" onPress={() => setEditedPriceStr('')} style={styles.sheetClearBtn}>
                  <X size={16} color={colors.textMuted} />
                </TouchableOpacity>
              ) : null}
              <Text style={[styles.sheetSuffix, { color: colors.textSecondary }]}>
                {sign} / {editingItem.unit}
              </Text>
            </View>

            {/* Live Calculation Preview */}
            <Text style={[styles.previewFormula, { color: colors.text }]}>
              {editingItem.quantity} {editingItem.unit} × {previewPrice.toLocaleString('ru-RU')} ={' '}
              <Text style={{ fontWeight: typography.weight.bold }}>
                {previewTotal.toLocaleString('ru-RU')} {sign}
              </Text>
            </Text>

            {/* Faqat shu savdo uchun Notice */}
            <View style={[styles.sheetNotice, { backgroundColor: colors.surfaceSecondary }]}>
              <Info size={16} color={colors.textSecondary} style={{ marginRight: spacing.sm }} />
              <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
                Faqat shu savdo uchun
              </Text>
            </View>

            {priceError ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{priceError}</Text> : null}
            {/* Apply Button */}
            <Button
              title="Qo'llash"
              fullWidth
              size="lg"
              onPress={handleApplyPrice}
              style={styles.applyBtn}
            />
          </View>
        ) : null}
      </BottomSheet>

      {/* Discount Sheet (F-03): a line's own or the whole receipt's */}
      <DiscountSheet
        sign={currencyWord(cartCurrency(items))}
        key={discountFor ? String(discountFor.variantId ?? 'receipt') : 'closed'}
        target={discountFor?.target ?? null}
        onClose={() => setDiscountFor(null)}
        preview={previewDiscount}
        onApply={discount => applyDiscount(discount)}
        onRemove={() => applyDiscount(null)}
      />

      {/* Customer Picker Sheet */}
      <CustomerPickerSheet
        visible={showCustomerPicker}
        onClose={() => setShowCustomerPicker(false)}
        selectedCustomerId={customer?.id}
        onSelectCustomer={(cust) => {
          setCustomer(cust);
          setShowCustomerPicker(false);
        }}
        onClearCustomer={() => {
          setCustomer(null);
          setShowCustomerPicker(false);
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerActionBtn: {
    padding: spacing.xs,
  },
  topInfoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  title: {
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
  },
  subStats: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  clearText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.semibold,
    marginLeft: 4,
  },
  controlsCard: {
    marginHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  customerAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerInfoCol: {
    flex: 1,
    marginLeft: spacing.sm,
  },
  customerMicroLabel: {
    fontSize: 10,
    fontWeight: '500',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  customerName: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
    marginTop: 1,
  },
  chevron: {
    fontSize: typography.size.md,
  },
  controlDivider: {
    height: 1,
  },
  wholesaleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    minHeight: 44,
  },
  wholesaleInfo: {
    flex: 1,
    paddingRight: spacing.sm,
  },
  wholesaleTitle: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  wholesaleSubtext: {
    fontSize: typography.size.xs,
    marginTop: 1,
  },
  searchAddBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.lg,
    paddingLeft: spacing.md,
    paddingRight: 6,
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  searchAddInput: {
    flex: 1,
    fontSize: typography.size.sm,
    paddingVertical: 0,
  },
  scanIconBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartContent: {
    flex: 1,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
  },
  tableColHeader: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  colProduct: {
    flex: 2.2,
  },
  colPrice: {
    flex: 1.5,
    alignItems: 'center',
  },
  colQty: {
    flex: 0.9,
    alignItems: 'center',
  },
  colTotal: {
    flex: 1.4,
    alignItems: 'flex-end',
  },
  colAction: {
    width: 24,
    alignItems: 'center',
    position: 'relative',
  },
  listContent: {
    paddingBottom: 80,
  },
  cartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 7, // compact row height
    borderBottomWidth: 1,
  },
  productCell: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  thumbBox: {
    width: 26,
    height: 26,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  productTextWrapper: {
    flex: 1,
  },
  productName: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  productUnit: {
    fontSize: 11,
  },
  priceEditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 6,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  priceText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  qtyText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  lineTotalText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.bold,
  },
  rowMenuPopup: {
    position: 'absolute',
    right: 20,
    top: -20,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.xs,
    zIndex: 10,
    width: 120,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 4,
  },
  menuAction: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  menuActionText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  discountBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: 4,
    borderTopWidth: 1,
  },
  receiptDiscountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radius.sm,
  },
  stickyBottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
  },
  totalWrapper: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  totalLabel: {
    fontSize: typography.size.sm,
    marginRight: 6,
  },
  totalAmountText: {
    fontSize: typography.size.lg,
    fontWeight: typography.weight.bold,
  },
  checkoutBtn: {
    minWidth: 160,
  },
  emptyContainer: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxl * 1.5,
  },
  emptyBasketWrapper: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyTitle: {
    fontSize: typography.size.lg,
    fontWeight: typography.weight.bold,
    marginBottom: spacing.xs,
  },
  emptySubtext: {
    fontSize: typography.size.sm,
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
  emptyAddBtn: {
    marginBottom: spacing.sm,
  },
  emptyScanBtn: {
    marginBottom: spacing.lg,
  },
  loadFixtureBtn: {
    padding: spacing.sm,
  },
  loadFixtureText: {
    fontSize: typography.size.xs,
    textDecorationLine: 'underline',
  },
  priceSheetContent: {
    paddingVertical: spacing.sm,
  },
  sheetProductHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  sheetThumbBox: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  sheetProductText: {
    flex: 1,
  },
  sheetProductName: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.bold,
  },
  sheetProductUnit: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  sheetInputLabel: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
    marginBottom: spacing.xs,
  },
  sheetInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    height: 48,
    marginBottom: spacing.md,
  },
  sheetInputField: {
    flex: 1,
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
  },
  sheetClearBtn: {
    padding: spacing.xs,
    marginRight: spacing.sm,
  },
  sheetSuffix: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.medium,
  },
  previewFormula: {
    fontSize: typography.size.sm,
    marginBottom: spacing.md,
  },
  sheetNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.xl,
  },
  noticeText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  applyBtn: {
    marginBottom: spacing.md,
  },
});
