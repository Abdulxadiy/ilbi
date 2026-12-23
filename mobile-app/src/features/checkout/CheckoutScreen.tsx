import { KeyboardRegion } from '../../components/ui/KeyboardRegion';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRetailQuote } from './useRetailQuote';
import { acceptedRetailSale } from './saleResponse';
import { isIsoDate } from '../../domain/date';
import { usePermissions } from '../auth/usePermissions';
import { tryMoney, moneyDifference, parseMoney } from '../../domain/money';
import React, { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { Banknote, Check, Clock, CreditCard, Download, Gift, Plus, Receipt, Share2, X } from 'lucide-react-native';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { Button } from '../../components/ui/Button';
import { useCart } from '../cart/CartContext';
import { useTheme } from '../../theme/ThemeContext';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { CheckMark } from '../../components/ui/CheckMark';
import { radius, spacing, typography } from '../../theme/tokens';
import { request, captureAuthScope, assertAuthScope } from '../../api/client';
import { useAuth } from '../auth/AuthContext';
import { withFinancialIdentity, confirmFinancialIdentity, rejectFinancialIdentity, getFinancialIntent } from '../../api/financialIdentity';
import { useFormErrors } from '../../hooks/useFormErrors';
import { formError } from '../../api/validation';
import { Input } from '../../components/ui/Input';
import { failureDetails } from '../../api/errors';
import { debtLimitRefusal, type DebtLimitRefusal } from './debtLimit';
import { DebtLimitLine, OverLimitPanel } from './DebtLimitPanel';
import { cartPlanLines, discountPayload, planCart, saleDiscountView } from '../cart/discounts';
import { changedQuote, isPromotionsChanged, quoteOffs } from '../cart/promotions';
import { usePromotionQuote } from '../cart/usePromotionQuote';
import { useDiscountPolicy } from '../cart/useDiscountPolicy';
import { EMPTY_PARTS, PART_KINDS, PART_LABELS, fillRemainder, mixedPaymentPlan, receiptParts, type PaymentParts } from './mixedPayment';
import { earnsOnReceipt, saleBonusView } from '../cart/bonus';
import { useBonusCustomer } from '../cart/useBonusCustomer';
import { cartCurrency, currencySign, currencyWord } from '../cart/currency';
import { SaveCustomerCard } from './SaveCustomerCard';
import { newCustomerErrors, newCustomerName, newCustomerPayload } from './newCustomer';

export type PaymentMethod = 'cash' | 'card' | 'debt' | 'mixed';

export const CheckoutScreen: React.FC = () => <SafeAreaView edges={['bottom']} style={{ flex: 1 }}><CheckoutBody /></SafeAreaView>;
const CheckoutBody: React.FC = () => {
  const navigation = useNavigation();
  const { user, activeTenant } = useAuth();
  const submitting = useRef(false);
  const { requirePermission, can } = usePermissions();
  const { colors } = useTheme();
  const {
    cartId, partner, wholesale2, payment, setPayment, flushDraft, ready,
    items,
    customer,
    totalAmount,
    totalQuantity,
    totalTypes,
    clearCart,
    receiptDiscount,
    setCustomer,
  } = useCart();

  // Discounts (F-03): the quote counts them with the shop's VAT; until it answers, the cart's own sum.
  // The cart already held them to this user's limit, and the server checks it again on the sale.
  // Promotions (F-11): the server plans them; the till shows what it was told and sends the same
  // claim back with the sale. Nothing is asked for a partner or B2B sale.
  const policy = useDiscountPolicy();
  // Dollar goods make a dollar receipt; bonus points and promotions are so'm-only.
  const currency = cartCurrency(items), sign = currencySign(currency), word = currencyWord(currency), usd = currency === 'USD';
  const promotionsOn = policy.promotionsRunning > 0 && !partner && !customer?.targetTenantId && !usd;
  const promotion = usePromotionQuote(items, promotionsOn);
  const promoOffs = Object.fromEntries(quoteOffs(promotion.shown));
  const discounts = { receipt: receiptDiscount ?? null, promoOffs };
  const quoteState = useRetailQuote(items, partner, discounts);
  const localPlan = planCart(cartPlanLines(items, null, quoteOffs(promotion.shown)), discounts.receipt, {}, null, currency);
  const payableTotal = quoteState.quote?.totalAmount ?? (localPlan.problem ? totalAmount : localPlan.total);
  const discounted = Boolean(discountPayload(discounts.receipt)) || items.some(item => Boolean(discountPayload(item.discount)));
  const [expiryConsent, setExpiryConsent] = useState('');
  const validation = useFormErrors();
  const cashFocus = useFieldFocus({ error: Boolean(validation.errors.cash_received) });
  const paymentMethod = payment.method, cashReceivedStr = payment.cashReceived;
  const [overLimit, setOverLimit] = useState<DebtLimitRefusal | null>(null);
  const setPaymentMethod = (method: PaymentMethod) => { setPayment({ method }); validation.clear(); setOverLimit(null); };
  const setCashReceivedStr = (value: string) => { setPayment({ cashReceived: value }); validation.clear('cash_received'); };
  // F-04: one receipt paid partly in cash, by card, on credit and with bonus points.
  // F-10: the server says what this customer may pay with on this receipt; nothing is asked
  // without a tier running, without the permission, or for a partner or B2B sale.
  const bonusAllowed = policy.canUseBonus && !partner && !customer?.targetTenantId && !usd;
  const bonusOn = bonusAllowed && (policy.bonusRulesRunning > 0 || Boolean(customer));
  const bonusCustomer = useBonusCustomer(customer?.id, payableTotal, bonusOn);
  const bonusCard = bonusCustomer.card;
  const mixed = paymentMethod === 'mixed';
  // A draft from before bonus points has no bonus part; an absent part is no points.
  const parts: PaymentParts = { ...EMPTY_PARTS, ...payment.parts };
  const maxBonus = bonusAllowed ? bonusCard.spendable : 0;
  const mixedPlan = mixedPaymentPlan(parts, payableTotal, maxBonus, word);
  const bonusSpent = mixed ? mixedPlan.bonus : 0;
  const bonusEarns = earnsOnReceipt(bonusCard, payableTotal, bonusSpent);
  const creditAmount = paymentMethod === 'debt' ? payableTotal : mixed ? mixedPlan.debt : 0;
  const needsCustomer = paymentMethod === 'debt' || creditAmount > 0;
  // The customer this sale saves into the base; one already chosen leaves nobody to save.
  const newCustomer = customer ? undefined : payment.newCustomer;
  const customerName = customer?.name || (newCustomer ? newCustomerName(newCustomer) : '');
  const [savedCustomer, setSavedCustomer] = useState('');
  const setParts = (next: PaymentParts) => { setPayment({ parts: next }); validation.clear('payments'); setOverLimit(null); };
  const [loading, setLoading] = useState(false);
  const [confirmedSale, setConfirmedSale] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completionWarning, setCompletionWarning] = useState<string | null>(null);
  const [confirmationIntent, setConfirmationIntent] = useState<{ operation: string; key: string } | null>(null);

  const parsedCash = tryMoney(cashReceivedStr);
  const cashReceived = parsedCash ?? 0;
  const change = Math.max(0, moneyDifference(cashReceived, payableTotal));

  const persistConfirmation = async (sale: any, operation: string, key: string) => {
    try {
      await confirmFinancialIdentity(operation, user?.id, activeTenant?.id, key, sale);
      clearCart(); setCompletionWarning(null);
    } catch (error) {
      setCompletionWarning('Savdo serverda tasdiqlandi, qurilmaga yozish yakunlanmadi. Savdoni qayta yaratmang. ' + (failureDetails(error).message || 'Qayta saqlang.'));
    }
  };
  // allowOverLimit: sent again after the server refused a credit sale past the customer's
  // limit (F-30) and a user who may confirm it did; the server ignores it from anyone else.
  const handleCompleteSale = async (allowOverLimit = false) => {
    if (submitting.current) return;
    validation.clear(); setOverLimit(null);
    if (!ready || !cartId) { setError('Savat qoralamasi tayyor emas.'); return; }
    if (!items.length) { setError('Savat bo‘sh'); return; }
    if (mixed && mixedPlan.problem) { validation.setErrors({ payments: mixedPlan.problem }); return; }
    if (needsCustomer && !customer && !newCustomer) { setError('Nasiya savdo uchun mijozni tanlang yoki bazaga saqlang.'); return; }
    const customerErrors = newCustomer ? newCustomerErrors(newCustomer) : {};
    if (Object.keys(customerErrors).length) { validation.setErrors(customerErrors); setError('Yangi mijoz ma’lumotini tekshiring yoki «Saqlamaslik»ni bosing.'); return; }
    if (bonusSpent > 0 && !customer) { setError('Bonus ball bilan to‘lash uchun mijozni tanlang.'); return; }
    if (mixed && customer?.targetTenantId) { setError('B2B savdo bitta to‘lov turida rasmiylashtiriladi.'); return; }
    if (needsCustomer && payment.dueDate && !isIsoDate(payment.dueDate)) { validation.setErrors({ debt_due_date: 'Qaytarish sanasini YYYY-MM-DD ko‘rinishida kiriting.' }); return; }
    if (paymentMethod === 'cash' && parsedCash === null) { validation.setErrors({ cash_received: 'Berilgan summani to‘g‘ri kiriting' }); return; }
    if (usd && customer?.targetTenantId) { setError('Boshqa do‘konga (B2B) savdo so‘mda bo‘ladi: dollar tovarni chakana soting.'); return; }
    if (discounted && customer?.targetTenantId) { setError('B2B savdoda chegirma berilmaydi: narxni do‘konlar o‘zaro kelishadi.'); return; }
    submitting.current = true; setError(null); setLoading(true);
    const operation = 'sale:' + cartId;
    const authScope = captureAuthScope(user?.id, activeTenant?.id);
    let identity: string | null = null;
    const payload = {
      is_partner_sale: partner, payment_type: paymentMethod, counterparty_id: customer?.id || null,
      ...(newCustomer ? { new_customer: newCustomerPayload(newCustomer) } : {}),
      // Ulgurji 2 (the hidden Ombor box): the server checks the permission again.
      ...(partner && wholesale2 && can('catalog.view_wholesale2') ? { wholesale2: true } : {}),
      ...(mixed ? { payments: mixedPlan.payload } : {}),
      ...(needsCustomer ? { debt_due_date: payment.dueDate || null } : {}),
      ...(allowOverLimit ? { allow_over_limit: true } : {}),
      items: items.map(i => {
        const discount = discountPayload(i.discount);
        return { product_variant_id: i.variantId, quantity: i.quantity, unit_price: i.unitPrice, ...(discount ? { discount } : {}) };
      }),
      ...(discountPayload(discounts.receipt) ? { discount: discountPayload(discounts.receipt) } : {}),
      // F-11: the promotions the cashier saw ([] when none). The server counts them again.
      promotions: promotion.shown.claim,
    };
    try {
      requirePermission('sales.add_sale');
      await flushDraft();
      assertAuthScope(authScope);
      const saved = user && activeTenant ? await getFinancialIntent(operation, user.id, activeTenant.id) : null;
      const replay = saved && (saved.status === 'pending' || saved.status === 'confirmed');
      // The promotions are asked again for this very cart: a changed total is shown, not charged.
      if (!replay && promotionsOn) {
        const current = await promotion.refresh();
        if (current.offText !== promotion.shown.offText) throw Error('Aksiyalar yangilandi: yangi summani tekshirib, qayta tasdiqlang.');
        payload.promotions = current.claim;
      }
      const fresh = replay ? null : await quoteState.reload();
      if (fresh && paymentMethod === 'cash' && cashReceived < fresh.totalAmount) throw formError({ cash_received: 'To‘lov summasi yetarli emas. Yangilangan yakuniy summani tekshiring.' });
      if (fresh && mixed && mixedPaymentPlan(parts, fresh.totalAmount, maxBonus, word).problem) throw formError({ payments: `Yakuniy summa ${fresh.totalAmount.toLocaleString('ru-RU')} ${word} bo‘ldi: qismlarni qayta taqsimlang.` });
      if (fresh?.warnings.length && expiryConsent !== fresh.warningKey) throw Error('Muddati o‘tgan partiyalar ogohlantirishini o‘qib, tasdiqlang.');
      const tax = (replay ? (saved.payload as any)?.expected_tax_settings : fresh?.settings) || quoteState.quote?.settings;
      if (!tax) throw Error('Soliq sozlamalari tasdiqlanmadi. Qayta tekshiring.');
      assertAuthScope(authScope);
      const body = await withFinancialIdentity(operation, { ...payload, expected_tax_settings: tax }, user?.id, activeTenant?.id);
      identity = body.idempotency_key;
      assertAuthScope(authScope);
      const result = saved?.status === 'confirmed' && saved.result?.id ? saved.result : acceptedRetailSale(await request('/sales/', { method: 'POST', body }), currency);
      assertAuthScope(authScope);
      if (!Number.isSafeInteger(Number(result?.id)) || Number(result.id) < 1) throw Error('Server savdoni tasdiqlamadi');
      const acceptedTotal = parseMoney(result.total_amount);
      const accepted = { ...result, counterparty_name: result.counterparty_name || customer?.name,
        counterparty_phone: result.counterparty_phone || customer?.phoneNumber,
        total_amount: acceptedTotal, ...(paymentMethod === 'cash' ? { cash_received: cashReceived, change: moneyDifference(cashReceived, acceptedTotal) } : {}),
      };
      // A number the base already had puts the receipt on its customer. No name back: a server
      // before v2.2.4, which takes the sale and knows nothing of `new_customer`.
      setSavedCustomer(!newCustomer ? '' : !accepted.counterparty_name ? 'Mijoz bazaga saqlanmadi: avval platformani yangilang.'
        : accepted.counterparty_name === newCustomerName(newCustomer) ? 'Mijoz bazaga saqlandi' : 'Chek bazadagi mijoz nomiga yozildi');
      setConfirmedSale(accepted); setConfirmationIntent({ operation, key: identity });
      await persistConfirmation(accepted, operation, identity);
    } catch (err) {
      const details = failureDetails(err);
      validation.capture(err);
      let storageFailure = '';
      // A 409 "promotions_changed" is raised before anything is written, so this attempt is over
      // and its key is released; the cashier confirms the new figures with a new one.
      const promotionsChanged = isPromotionsChanged(err);
      if (identity && user && activeTenant && details.status >= 400 && details.status < 500
        && (promotionsChanged || ![408, 409, 425, 429].includes(details.status))) {
        try { await rejectFinancialIdentity(operation, user.id, activeTenant.id, identity, details.message); }
        catch { storageFailure = ' Amalning rad etilgan holati qurilmaga yozilmadi; avvalgi yozuv saqlandi.'; }
      }
      const refusal = debtLimitRefusal(err);
      if (promotionsChanged) {
        promotion.accept(changedQuote(err));
        setError((details.message || 'Aksiyalar o‘zgardi: yangi summani tekshirib, qayta tasdiqlang.') + storageFailure);
      } else if (refusal) { setOverLimit(refusal); setError(storageFailure.trim() || null); }
      else setError((details.message || 'Savdoni yakunlashda xatolik yuz berdi') + storageFailure);
    } finally { submitting.current = false; setLoading(false); }
  };

  const handleStartNewSale = () => {
    if (completionWarning) return;
    setConfirmedSale(null);
    navigation.navigate('Savdo');
  };

  if (confirmedSale) {
    // Board 23C: Confirmed Sale View. The cart is empty by now: the receipt says its currency.
    const sign = currencySign(confirmedSale.currency === 'USD' ? 'USD' : 'UZS');
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHeader onGoBack={handleStartNewSale} />

        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.confirmedContent}>
          {/* Success Checkmark Circle */}
          <View style={[styles.successIconWrapper, { backgroundColor: colors.surface }]}>
            <Check size={40} color={colors.text} strokeWidth={2.5} />
          </View>

          <Text style={[styles.successTitle, { color: colors.text }]}>{confirmedSale._preview ? 'Demo savdo yakunlandi' : 'Savdo yakunlandi'}</Text>
          <Text style={[styles.successSubtext, { color: colors.textSecondary }]}>
            Sotuv muvaffaqiyatli amalga oshirildi.
          </Text>

          {completionWarning ? <View style={{ gap: 12, marginBottom: 16 }}><Text accessibilityRole="alert" style={{ color: colors.danger }}>{completionWarning}</Text><Button title="Tasdiqni qurilmaga qayta saqlash" onPress={() => { if (confirmationIntent) void persistConfirmation(confirmedSale, confirmationIntent.operation, confirmationIntent.key); }} /></View> : null}
          {/* Details Card */}
          <View style={[styles.detailsCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Chek raqami</Text>
              <Text style={[styles.detailValue, { color: colors.text }]}>
                #{confirmedSale.receipt_number || confirmedSale.id}
              </Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Jami summa</Text>
              <Text style={[styles.detailValue, { color: colors.text, fontWeight: typography.weight.bold }]}>
                {Number(confirmedSale.total_amount).toLocaleString('ru-RU')} {sign}
              </Text>
            </View>

            {saleDiscountView(confirmedSale) ? (
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Chegirma</Text>
                <Text testID="confirmed-sale-discount" style={[styles.detailValue, { color: colors.success }]}>
                  −{saleDiscountView(confirmedSale)!.amount.toLocaleString('ru-RU')} {sign}
                </Text>
              </View>
            ) : null}

            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Mijoz</Text>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.detailValue, { color: colors.text }]}>
                  {confirmedSale.counterparty_name || customer?.name || 'Umumiy mijoz'}
                </Text>
                <Text style={[styles.detailSubValue, { color: colors.textSecondary }]}>
                  {confirmedSale.counterparty_phone || customer?.phoneNumber || ''}
                </Text>
                {savedCustomer ? <Text testID="confirmed-saved-customer" style={[styles.detailSubValue, { color: colors.success }]}>{savedCustomer}</Text> : null}
              </View>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>To&#39;lov usuli</Text>
              <Text style={[styles.detailValue, { color: colors.text }]}>
                {confirmedSale.payment_type === 'cash'
                  ? 'Naqd'
                  : confirmedSale.payment_type === 'card'
                  ? 'Karta'
                  : confirmedSale.payment_type === 'mixed'
                  ? 'Aralash'
                  : 'Nasiya'}
              </Text>
            </View>
            {confirmedSale.payment_type === 'mixed' ? receiptParts(confirmedSale).map(part => (
              <View key={part.kind} testID={`confirmed-part-${part.kind}`} style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>{part.label}</Text>
                <Text style={[styles.detailValue, { color: colors.text }]}>{part.amount.toLocaleString('ru-RU')} {sign}</Text>
              </View>
            )) : null}
            {/* F-10: nechta ball yig'ildi va karta qoldig'i qancha bo'ldi */}
            {(() => {
              const saved = saleBonusView(confirmedSale);
              if (!saved) return null;
              return (
                <View testID="confirmed-bonus" style={{ gap: 2 }}>
                  {saved.earned > 0 ? (
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>{saved.earnedLabel}</Text>
                      <Text style={[styles.detailValue, { color: colors.success }]}>{saved.earned.toLocaleString('ru-RU')} so&#39;m</Text>
                    </View>
                  ) : null}
                  <View style={styles.detailRow}>
                    <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Bonus qoldiq</Text>
                    <Text style={[styles.detailValue, { color: colors.text }]}>{saved.balanceAfter.toLocaleString('ru-RU')} so&#39;m</Text>
                  </View>
                </View>
              );
            })()}

            {confirmedSale.payment_type === 'cash' ? (
              <>
                <View style={styles.detailRow}>
                  <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Berildi</Text>
                  <Text style={[styles.detailValue, { color: colors.text }]}>
                    {Number(confirmedSale.cash_received).toLocaleString('ru-RU')} {sign}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>{confirmedSale.change < 0 ? 'Yetishmayotgan to‘lov' : 'Qaytim'}</Text>
                  <Text style={[styles.detailValue, { color: colors.text, fontWeight: typography.weight.bold }]}>
                    {Math.abs(Number(confirmedSale.change)).toLocaleString('ru-RU')} {sign}
                  </Text>
                </View>
              </>
            ) : null}
          </View>

          {/* 3 Action Buttons (Chekni ochish, Ulashish, PDF yuklab olish) */}
          <View style={styles.confirmedActionsRow}>
            <TouchableOpacity accessibilityRole="button"
              onPress={() => navigation.navigate('ReceiptView', { sale: confirmedSale })}
              style={[styles.confirmedActionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Receipt size={22} color={colors.text} />
              <Text style={[styles.confirmedActionLabel, { color: colors.text }]}>Chekni ochish</Text>
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button"
              onPress={() => navigation.navigate('ShareSheet', { sale: confirmedSale })}
              style={[styles.confirmedActionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Share2 size={22} color={colors.text} />
              <Text style={[styles.confirmedActionLabel, { color: colors.text }]}>Ulashish</Text>
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button"
              onPress={() => navigation.navigate('PdfExport', { sale: confirmedSale })}
              style={[styles.confirmedActionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Download size={22} color={colors.text} />
              <Text style={[styles.confirmedActionLabel, { color: colors.text }]}>PDF yuklab olish</Text>
            </TouchableOpacity>
          </View>

          {/* Primary New Sale Button */}
          <Button
            disabled={Boolean(completionWarning)}
            title="Yangi savdo"
            icon={<Plus size={18} color={colors.primaryActionText} />}
            fullWidth
            size="lg"
            onPress={handleStartNewSale}
            style={styles.confirmedNewSaleBtn}
          />
        </ScrollView>
      </View>
    );
  }

  // Board 23B: Payment Screen
  return (
    <KeyboardRegion

      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ScreenHeader onGoBack={() => navigation.goBack()} />

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Text style={[styles.pageTitle, { color: colors.text }]}>To&#39;lov</Text>

        {/* Customer Card */}
        <View style={[styles.customerCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.initialsCircle, { backgroundColor: colors.surfaceSecondary }]}>
            <Text style={[styles.initialsText, { color: colors.text }]}>
              {customerName ? customerName.slice(0, 2).toUpperCase() : 'AV'}
            </Text>
          </View>
          <View style={styles.customerTextCol}>
            <Text style={[styles.customerCardName, { color: colors.text }]}>
              {customerName || 'Umumiy mijoz'}
            </Text>
            <Text style={[styles.customerCardStats, { color: colors.textSecondary }]}>
              {totalTypes} tur • {totalQuantity} dona
            </Text>
          </View>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </View>

        {!customer ? (
          <SaveCustomerCard draft={newCustomer} errors={validation.errors} disabled={loading} onCredit={needsCustomer}
            onChange={(draft, field) => { setPayment({ newCustomer: draft }); if (field) validation.clear('new_customer.' + field); else validation.clear(); setError(null); }}
            onChooseKnown={known => { setCustomer(known); validation.clear(); setError(null); }} />
        ) : null}

        {/* Grand Total */}
        <Text style={[styles.dueLabel, { color: colors.textSecondary }]}>Jami summa</Text>
        <Text style={[styles.dueAmount, { color: colors.text }]}>
          {payableTotal.toLocaleString('ru-RU')} {sign}
        </Text>

        {quoteState.loading && <Text style={{ color: colors.textSecondary }}>Qoldiq va soliq sozlamalari tekshirilmoqda…</Text>}
        {quoteState.error ? <View style={{ gap: 8 }}><Text accessibilityRole="alert" style={{ color: colors.danger }}>{quoteState.error}</Text><Button title="Qoldiq va soliqlarni qayta tekshirish" variant="secondary" onPress={() => { void quoteState.reload().catch(() => {}); }} /></View> : null}
        {quoteState.quote?.promotion ? (
          <View testID="checkout-promotion" style={{ gap: 2, marginBottom: 8 }}>
            <Text style={{ color: colors.textSecondary }}>
              {quoteState.quote.discount ? 'Aksiya va chegirmasiz' : 'Aksiyasiz'}: {quoteState.quote.promotion.before.toLocaleString('ru-RU')} {word}
            </Text>
            <Text style={{ color: colors.success }}>Aksiyalar: −{quoteState.quote.promotion.amount.toLocaleString('ru-RU')} {word}</Text>
          </View>
        ) : null}
        {quoteState.quote?.discount ? (
          <View testID="checkout-discount" style={{ gap: 2, marginBottom: 8 }}>
            <Text style={{ color: colors.textSecondary }}>Chegirmasiz: {quoteState.quote.discount.totalBefore.toLocaleString('ru-RU')} {word}</Text>
            {quoteState.quote.discount.lines > 0 ? <Text style={{ color: colors.success }}>Tovar chegirmalari: −{quoteState.quote.discount.lines.toLocaleString('ru-RU')} {word}</Text> : null}
            {quoteState.quote.discount.receipt > 0 ? <Text style={{ color: colors.success }}>Chek chegirmasi: −{quoteState.quote.discount.receipt.toLocaleString('ru-RU')} {word}</Text> : null}
          </View>
        ) : null}
        {quoteState.quote ? <Text style={{ color: colors.textSecondary, marginBottom: 16 }}>Soliqsiz: {quoteState.quote.subtotalAmount.toLocaleString('ru-RU')} · QQS: {quoteState.quote.taxAmount.toLocaleString('ru-RU')} · {quoteState.quote.settings.price_includes_vat ? 'QQS narx ichida' : 'QQS narxga qo‘shiladi'}</Text> : null}
        {quoteState.quote?.warnings.length ? <View style={{ gap: 10, padding: 12, marginBottom: 16, borderColor: colors.warning, borderWidth: 1, borderRadius: 10 }}><Text accessibilityRole="alert" style={{ color: colors.text }}>Muddati o‘tgan partiyalar: {quoteState.quote.warnings.join('; ')}</Text><TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: expiryConsent === quoteState.quote.warningKey }} onPress={() => setExpiryConsent(expiryConsent === quoteState.quote!.warningKey ? '' : quoteState.quote!.warningKey)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}><CheckMark checked={expiryConsent === quoteState.quote.warningKey} /><Text style={{ color: colors.text, flex: 1 }}>Ogohlantirishni o‘qidim</Text></TouchableOpacity></View> : null}
        {/* 3 Payment Methods: Naqd, Karta, Nasiya */}
        <View style={styles.paymentMethodsRow}>
          <TouchableOpacity accessibilityRole="button"
            onPress={() => setPaymentMethod('cash')}
            style={[
              styles.methodBtn,
              {
                backgroundColor: paymentMethod === 'cash' ? colors.primaryAction : colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Banknote
              size={20}
              color={paymentMethod === 'cash' ? colors.primaryActionText : colors.text}
            />
            <Text
              style={[
                styles.methodText,
                { color: paymentMethod === 'cash' ? colors.primaryActionText : colors.text },
              ]}
            >
              Naqd
            </Text>
          </TouchableOpacity>

          <TouchableOpacity accessibilityRole="button"
            onPress={() => setPaymentMethod('card')}
            style={[
              styles.methodBtn,
              {
                backgroundColor: paymentMethod === 'card' ? colors.primaryAction : colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <CreditCard
              size={20}
              color={paymentMethod === 'card' ? colors.primaryActionText : colors.text}
            />
            <Text
              style={[
                styles.methodText,
                { color: paymentMethod === 'card' ? colors.primaryActionText : colors.text },
              ]}
            >
              Karta
            </Text>
          </TouchableOpacity>

          <TouchableOpacity accessibilityRole="button"
            onPress={() => setPaymentMethod('debt')}
            style={[
              styles.methodBtn,
              {
                backgroundColor: paymentMethod === 'debt' ? colors.primaryAction : colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Clock
              size={20}
              color={paymentMethod === 'debt' ? colors.primaryActionText : colors.text}
            />
            <Text
              style={[
                styles.methodText,
                { color: paymentMethod === 'debt' ? colors.primaryActionText : colors.text },
              ]}
            >
              Nasiya
            </Text>
          </TouchableOpacity>
        </View>

        {needsCustomer ? <DebtLimitLine customer={customer} total={creditAmount} /> : null}
        {needsCustomer && <Input label="Qarzni qaytarish sanasi (ixtiyoriy)" accessibilityLabel="Qarzni qaytarish sanasi" placeholder="YYYY-MM-DD" value={payment.dueDate} error={validation.errors.debt_due_date} onChangeText={dueDate => { setPayment({ dueDate }); validation.clear('debt_due_date'); }} maxLength={10} />}
        {/* Cash Received Input & Change (For Cash) */}
        {paymentMethod === 'cash' ? (
          <View style={styles.cashSection}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Mijoz berdi</Text>
            <View
              style={[
                styles.cashInputBox,
                {
                  backgroundColor: validation.errors.cash_received ? colors.dangerSurface : colors.surface,
                  borderColor: validation.errors.cash_received ? colors.danger : colors.border,
                },
                cashFocus.ring,
              ]}
            >
              <TextInput
                accessibilityLabel="Mijoz berdi"
                value={cashReceivedStr}
                onChangeText={setCashReceivedStr}
                keyboardType="decimal-pad"
                aria-invalid={Boolean(validation.errors.cash_received)}
                onFocus={cashFocus.onFocus}
                onBlur={cashFocus.onBlur}
                style={[styles.cashInputField, { color: colors.text }, noOutline]}
              />
              {cashReceivedStr ? (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Berilgan summani tozalash" onPress={() => setCashReceivedStr('')} style={styles.clearIconBtn}>
                  <X size={18} color={colors.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            {validation.errors.cash_received ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{validation.errors.cash_received}</Text> : null}

            <View style={styles.changeRow}>
              <Text style={[styles.changeLabel, { color: colors.textSecondary }]}>Qaytim</Text>
              <Text style={[styles.changeValue, { color: colors.text }]}>
                {change.toLocaleString('ru-RU')} {sign}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Bonus ball (F-10): mijozning qoldig'i, shu chekka ishlatiladigan qismi va yig'iladigan ball */}
        {bonusOn && !newCustomer && (!customer || bonusCard.rulesRunning > 0 || bonusCard.balance > 0) ? (
          <View testID="bonus-panel" style={[styles.bonusPanel, { borderColor: colors.border, backgroundColor: colors.surface }]}>
            {!customer ? (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Bonus ball uchun mijozni tanlang.</Text>
            ) : (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Gift size={15} color={colors.text} />
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>Bonus ball</Text>
                  </View>
                  <Text testID="bonus-balance" style={{ color: colors.success, fontWeight: '800', fontSize: 14 }}>
                    Qoldiq: {bonusCard.balance.toLocaleString('ru-RU')} so‘m
                  </Text>
                </View>
                {bonusSpent > 0 ? (
                  <Text testID="bonus-used" style={{ color: colors.success, fontSize: 13, fontWeight: '600' }}>
                    Bu chekda ishlatiladi: {bonusSpent.toLocaleString('ru-RU')} so‘m
                  </Text>
                ) : bonusCard.canUse && maxBonus > 0 ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Ballarni ishlatish"
                    testID="bonus-use"
                    onPress={() => { setPaymentMethod('mixed'); setParts({ ...EMPTY_PARTS, ...parts, bonus: String(maxBonus) }); }}
                    style={{ alignSelf: 'flex-start', minHeight: 40, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: colors.success }}
                  >
                    <Text style={{ color: colors.success, fontWeight: '700', fontSize: 12.5 }}>
                      Ballarni ishlatish ({maxBonus.toLocaleString('ru-RU')} so‘m)
                    </Text>
                  </TouchableOpacity>
                ) : bonusCard.balance > 0 ? (
                  <Text style={{ color: colors.textSecondary, fontSize: 12.5 }}>
                    {bonusCard.canUse ? 'Bu chekda ball ishlatilmaydi.' : 'Ball bilan to‘lash uchun ruxsat yo‘q.'}
                  </Text>
                ) : null}
                {bonusEarns > 0 && payableTotal > 0 ? (
                  <Text testID="bonus-earns" style={{ color: colors.textSecondary, fontSize: 12.5 }}>
                    Bu chekdan {bonusEarns.toLocaleString('ru-RU')} so‘m ball yig‘iladi
                    {bonusCard.percent ? ` (${bonusCard.percent}%${bonusCard.ruleName ? `, «${bonusCard.ruleName}»` : ''})` : ''}
                    {bonusSpent > 0 ? '; ball bilan to‘langan qism ball keltirmaydi.' : '.'}
                  </Text>
                ) : null}
              </>
            )}
          </View>
        ) : null}

        {/* Aralash to'lov (F-04): naqd, karta, nasiya va bonus bitta chekda */}
        <View style={[styles.mixedPaymentRow, { borderTopColor: colors.borderSubtle, borderBottomColor: colors.borderSubtle }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.mixedTitle, { color: colors.text }]}>Aralash to&#39;lov</Text>
            <Text style={[styles.mixedSubtitle, { color: colors.textSecondary }]}>
              Naqd, karta, nasiya va bonus bitta chekda
            </Text>
          </View>
          <Switch
            accessibilityLabel="Aralash to‘lov"
            testID="mixed-switch"
            value={mixed}
            onValueChange={on => setPaymentMethod(on ? 'mixed' : 'cash')}
            trackColor={{ false: colors.border, true: colors.primaryAction }}
          />
        </View>
        {mixed ? (
          <View testID="mixed-payment" style={{ gap: 10, marginBottom: 16 }}>
            {PART_KINDS.filter(kind => kind !== 'bonus' || maxBonus > 0 || Number(parts.bonus) > 0).map(kind => (
              <View key={kind} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Input
                    label={`${PART_LABELS[kind]} (${word})`}
                    accessibilityLabel={`${PART_LABELS[kind]} qismi`}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    value={parts[kind]}
                    onChangeText={value => setParts({ ...parts, [kind]: value })}
                  />
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Qolganini ${PART_LABELS[kind].toLowerCase()}ga`}
                  onPress={() => setParts(fillRemainder(parts, payableTotal, kind, maxBonus))}
                  style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: colors.border, marginBottom: 4 }}
                >
                  <Text style={{ color: colors.text, fontSize: 12 }}>Qolgani</Text>
                </TouchableOpacity>
              </View>
            ))}
            <Text
              accessibilityRole={validation.errors.payments ? 'alert' : undefined}
              testID="mixed-payment-left"
              style={{ color: validation.errors.payments || mixedPlan.problem ? colors.warning : colors.success }}
            >
              Taqsimlandi: {mixedPlan.paid.toLocaleString('ru-RU')} / {payableTotal.toLocaleString('ru-RU')} {word} · {validation.errors.payments || mixedPlan.problem || 'Tayyor'}
            </Text>
          </View>
        ) : null}

        {overLimit ? <OverLimitPanel refusal={overLimit} customerName={customer?.name} loading={loading} onConfirm={() => { void handleCompleteSale(true); }} onDismiss={() => setOverLimit(null)} /> : null}
        {error && error !== quoteState.error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}

        {/* Complete Sale Button */}
        <Button
          title="Savdoni yakunlash"
          size="lg"
          fullWidth
          loading={loading}
          onPress={() => { void handleCompleteSale(); }}
          style={styles.submitBtn}
        />
      </ScrollView>
    </KeyboardRegion>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
  },
  pageTitle: {
    fontSize: typography.size.xxl,
    fontWeight: typography.weight.bold,
    marginBottom: spacing.md,
  },
  customerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.lg,
  },
  initialsCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  initialsText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.bold,
  },
  customerTextCol: {
    flex: 1,
  },
  customerCardName: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.bold,
  },
  customerCardStats: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  chevron: {
    fontSize: typography.size.lg,
  },
  dueLabel: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.medium,
  },
  dueAmount: {
    fontSize: typography.size.display,
    fontWeight: typography.weight.bold,
    marginBottom: spacing.xl,
  },
  paymentMethodsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.xl,
  },
  methodBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginHorizontal: 4,
  },
  methodText: {
    marginTop: spacing.xs,
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  cashSection: {
    marginBottom: spacing.lg,
  },
  inputLabel: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
    marginBottom: spacing.xs,
  },
  cashInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    height: 52,
    marginBottom: spacing.md,
  },
  cashInputField: {
    flex: 1,
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
  },
  clearIconBtn: {
    padding: spacing.xs,
  },
  changeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
  },
  changeLabel: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.medium,
  },
  changeValue: {
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
  },
  bonusPanel: {
    gap: 8,
    padding: 12,
    borderWidth: 1,
    borderRadius: radius.md,
    marginBottom: 12,
  },
  mixedPaymentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    marginBottom: spacing.xl,
  },
  mixedTitle: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  mixedSubtitle: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  errorText: {
    fontSize: typography.size.sm,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  submitBtn: {
    marginTop: spacing.sm,
    marginBottom: spacing.xxl,
  },
  confirmedContent: {
    alignItems: 'center',
    padding: spacing.xl,
  },
  successIconWrapper: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.lg,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
  },
  successTitle: {
    fontSize: typography.size.xxl,
    fontWeight: typography.weight.bold,
    marginBottom: spacing.xs,
  },
  successSubtext: {
    fontSize: typography.size.sm,
    marginBottom: spacing.xl,
  },
  detailsCard: {
    width: '100%',
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    marginBottom: spacing.xl,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
  },
  detailLabel: {
    fontSize: typography.size.sm,
  },
  detailValue: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.medium,
  },
  detailSubValue: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  confirmedActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: spacing.xl,
  },
  confirmedActionCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    marginHorizontal: 4,
  },
  confirmedActionLabel: {
    fontSize: 11,
    fontWeight: typography.weight.medium,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  confirmedNewSaleBtn: {
    marginBottom: spacing.xxl,
  },
});
