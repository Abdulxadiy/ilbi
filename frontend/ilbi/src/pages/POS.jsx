import IlbiLoader from '../components/common/IlbiLoader';
import { localStore } from '../utils/brandStorage.js';
import { countsPieces, settleCartQuantity } from '../utils/cartQuantity.js';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useScrollHint } from '../hooks/useScrollHint';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  CheckCircle,
  CreditCard,
  Banknote,
  Receipt,
  Zap,
  ShoppingBag,
  Printer,
  FileText,
  Camera,
  Info,
  Package,
  ChevronRight,
  ArrowLeft,
  DollarSign,
  AlertTriangle,
  X,
  User,
  UserCheck,
  UserX,
  Split,
  Gift,
  Landmark,
} from 'lucide-react';
import { catalogApi, salesApi, tenantApi } from '../api/client';
import Modal from '../components/common/Modal';
import CustomSelect from '../components/common/CustomSelect';
import ReceiptSlip, { printReceiptSlip } from '../components/common/ReceiptSlip';
import InvoiceA4Modal from '../components/common/InvoiceA4Modal';
import ShareDocumentButton from '../components/common/ShareDocumentButton';
import CameraBarcodeScanner from '../components/common/CameraBarcodeScanner';
import Pagination from '../components/common/Pagination';
import PriceInput from '../components/common/PriceInput';
import DebtDueDateField from '../components/common/DebtDueDateField';
import DebtLimitNote, { DebtLimitFigures } from '../components/sales/DebtLimitNote';
import DiscountEditor, { AddDiscountButton } from '../components/sales/DiscountEditor';
import MixedPaymentFields from '../components/pos/MixedPaymentFields';
import { EMPTY_PARTS, mixedPaymentPlan } from '../utils/mixedPayment';
import BonusPaymentPanel from '../components/pos/BonusPaymentPanel';
import SaveCustomerPanel, { SaveCustomerQuestion } from '../components/pos/SaveCustomerPanel';
import { useBonusCustomer } from '../hooks/useBonusCustomer';
import { addQuantity, scaleQuantityOf, transferPriceOf } from '../utils/variantCard';
import { lowPrice } from '../utils/lowPrice';
import { switchCart, switchReceiptDiscount, usdVariant } from '../utils/usdSale';
import { tileHue, tileInitials } from '../utils/productTile';
import { saleHasDebt } from '../utils/paymentLabels';
import { usePermission } from '../components/inventory/documents/usePermission';
import { useToast } from '../context/ToastContext';
import { useAlert, useConfirm } from '../context/ConfirmContext';
import { useTenant } from '../context/TenantContext';
import { getOrCreateRequestKey } from '../utils/requestKey';
import { customerPhones, newCustomerName, newCustomerPayload, newCustomerProblem } from '../utils/newCustomer';
import { useAuth } from '../hooks/useAuth';
import { usePersistedState } from '../hooks/usePersistedState';
import { useAccountDraft } from '../hooks/useAccountDraft';
import { useTenantCurrency } from '../hooks/useTenantCurrency';
import { calculateTaxLine, taxExpectation } from '../utils/receiptTax';
import { isDebtLimitError } from '../utils/debtLimit';
import { discountPayload, formatPercent, planCart } from '../utils/discounts.js';
import { cartQuery, isPromotionsChanged, lineLabels, quoteHints, quoteLines, quoteOffs } from '../utils/promotions.js';
import { usePromotionQuote } from '../hooks/usePromotionQuote';

import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import { formatNumber, formatUSD } from '../utils/displayFormat';
import { WHOLESALE2_PERMISSION } from '../utils/prices';
import { isLowStock } from '../utils/lowStock';

const EMPTY_CART = [];

// How a line is named in discount messages, as the server names it.
const cartLineLabel = (variant) => {
  const product = variant.product_name || variant.name || 'Tovar';
  const name = variant.name || '';
  return name && name.toLowerCase() !== 'standart' && name !== product ? `${product} (${name})` : product;
};

export default function POS() {
  const toast = useToast();
  const confirm = useConfirm();
  const showAlert = useAlert();
  const { activeTenant } = useTenant();
  const searchInputRef = useRef(null);
  const categoryStripRef = useScrollHint();
  const { user } = useAuth();
  const checkoutStorageKey = `ilbi_checkout:${user?.id}:${activeTenant?.id}`;

  // Catalog State
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery.trim());
  const { items: variants, total: variantCount, page: posPage, setPage: setPosPage,
    refresh: loadVariants, loading: loadingProducts, error: productError } = usePaginatedList(
    catalogApi.getVariants, { search: debouncedSearch, category: selectedCategory },
    { tenantId: activeTenant?.id, pageSize: 20 },
  );
  const [checkoutVariants, setCheckoutVariants] = useState([]);
  const { settings: tenantSettings } = useTenantCurrency(activeTenant?.id);
  const usdRate = Number(tenantSettings?.usd_rate || 0);
  // Why this shop may not sell yet (no approved seller profile); null when it may.
  const salesBlockReason = tenantSettings?.sales_block_reason || null;
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutSettingsSnapshot, setCheckoutSettingsSnapshot] = useState(null);
  const receiptSettings = checkoutOpen && String(checkoutSettingsSnapshot?.tenantId) === String(activeTenant?.id)
    ? checkoutSettingsSnapshot.settings : tenantSettings?.receipt_settings || null;
  const [usdCalculatorOpen, setUsdCalculatorOpen] = useState(false);
  const [usdCalculatorAmount, setUsdCalculatorAmount] = useState('');
  const [usdCalculatorSaleTotalUzs, setUsdCalculatorSaleTotalUzs] = useState('');
  const POS_PAGE_SIZE = 20;

  // Ulgurji 1 (wholesale) price switch - persisted. The server calls it a partner sale.
  const [isPartnerSale, setIsPartnerSale] = useAccountDraft(
    'pos_partner_sale',
    false,
  );
  // Ulgurji 2, the cheapest wholesale price: only inside Ulgurji 1, only with its permission.
  const [isWholesale2, setIsWholesale2] = useAccountDraft('pos_wholesale2_sale', false);
  // F-28: the price a product card names for customers who pay by bank transfer. Off with Ulgurji 1.
  const [isTransferPrice, setIsTransferPrice] = useAccountDraft('pos_transfer_price', false);

  // Cart State - Persisted across routes and refreshes
  const [cart, setCart, resetCart] = useAccountDraft(
    'pos_cart',
    EMPTY_CART,
  );

  // A discount on the whole receipt (F-03); each line keeps its own on the cart item.
  const [receiptDiscount, setReceiptDiscount, resetReceiptDiscount] = useAccountDraft('pos_receipt_discount', null);
  // The USD sale ({ rate }): this receipt only, in dollars at the rate it was turned on with.
  // The cart's lines carry dollar copies of their variants while it is on.
  const [usdSale, setUsdSale, resetUsdSale] = useAccountDraft('pos_usd_sale', null);
  const usdSaleRate = Number(usdSale?.rate || 0);
  const usdMode = usdSaleRate > 0;
  // Goods of a dollar category always sell in dollars: a cart of them alone is a dollar
  // receipt, and next to so'm goods they make a second, dollar receipt (split checkout).
  const onlyDollarGoods = cart.length > 0 && cart.every((item) => item.variant.currency === 'USD');
  const dollarReceipt = usdMode || onlyDollarGoods;
  const mainCurrency = dollarReceipt ? 'USD' : 'UZS';
  const can = usePermission();
  const canWholesale2 = can(WHOLESALE2_PERMISSION);
  const wholesale2On = Boolean(isPartnerSale && isWholesale2 && canWholesale2);
  const [posPolicy, setPosPolicy] = useState({ tenantId: null, data: null });

  // Checkout Modal State
  const [paymentMethod, setPaymentMethod, resetPaymentMethod] = useAccountDraft('checkout_method', 'CASH');
  // F-04: the parts of a receipt paid partly in cash, by card and on credit.
  const [mixedParts, setMixedParts, resetMixedParts] = useAccountDraft('checkout_mixed_parts', EMPTY_PARTS);
  const [paidAmountUZS, setPaidAmountUZS, resetPaidUZS] = useAccountDraft('checkout_paid_uzs', '');
  const [paidAmountUSD, setPaidAmountUSD, resetPaidUSD] = useAccountDraft('checkout_paid_usd', '');
  const [counterpartySearch, setCounterpartySearch, resetCounterpartySearch] = useAccountDraft('checkout_search', '');
  const [selectedCounterpartyRow, setSelectedCounterpartyRow, resetCounterpartyRow] = useAccountDraft('checkout_customer', null);
  const settledCounterpartySearch = useDebouncedValue(counterpartySearch.trim());
  const counterpartyList = usePaginatedList(salesApi.getCounterparties, { search: settledCounterpartySearch },
    { tenantId: activeTenant?.id, enabled: checkoutOpen });
  const counterparties = [...counterpartyList.items];
  if (selectedCounterpartyRow && !counterparties.some(row => row.id === selectedCounterpartyRow.id)) counterparties.unshift(selectedCounterpartyRow);
  const [selectedCounterparty, setSelectedCounterparty, resetCounterparty] = useAccountDraft('checkout_customer_id', '');
  // A customer the cashier types in to save with this sale; null when nobody is being saved.
  const [newCustomerDraft, setNewCustomer, resetNewCustomer] = useAccountDraft('checkout_new_customer', null);
  const newCustomer = selectedCounterparty ? null : newCustomerDraft;
  const [debtDueDateDraft, setDebtDueDate, resetDebtDueDate] = useAccountDraft('checkout_debt_due_date', null);
  const debtDueDate = debtDueDateDraft ?? selectedCounterpartyRow?.debt_due_date ?? '';
  const [submittingSale, setSubmittingSale] = useState(false);

  // Receipt Modal State (supports multiple sales from split dual-currency checkout)
  const [completedSales, setCompletedSales] = useState([]);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [posInvoiceModalOpen, setPosInvoiceModalOpen] = useState(false);
  const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
  const [selectedPosInvoiceSale, setSelectedPosInvoiceSale] = useState(null);
  const [receiptPaperWidth, setReceiptPaperWidth] = usePersistedState('ilbi_receipt_paper_width', '58mm');
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth <= 900 : false));
  const [mobileTab, setMobileTab] = useState('catalog'); // 'catalog' | 'cart'

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 900);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (receiptSettings?.receipt_paper_width) setReceiptPaperWidth(receiptSettings.receipt_paper_width);
  }, [receiptSettings?.receipt_paper_width, setReceiptPaperWidth]);

  const previousTenantId = useRef(null);
  useEffect(() => {
    if (previousTenantId.current && String(previousTenantId.current) !== String(activeTenant?.id)) {
      setCheckoutOpen(false);
      setReceiptOpen(false);
    }
    previousTenantId.current = activeTenant?.id || null;
  }, [activeTenant?.id]);

  const handleOpenPosInvoice = (saleToOpen = null) => {
    const target = saleToOpen || (completedSales && completedSales.length > 0 ? completedSales[0] : null);
    if (target) {
      setSelectedPosInvoiceSale(target);
      setPosInvoiceModalOpen(true);
    }
  };

  const formatQuantity = (qty, unit = 'dona') => formatNumber(qty, unit === 'dona' ? 0 : 3);

  const formatPrice = (val, cur = 'UZS') => {
    const num = Number(val || 0);
    if (cur === 'USD') {
      return formatUSD(num);
    }
    return `${formatNumber(num)} UZS`;
  };
  // The receipt's own currency: so'm, or dollars in a USD sale.
  const money = (val) => formatPrice(val, mainCurrency);

  // Sotuv narxi; Ulgurji 1 in a wholesale sale; Ulgurji 2 where it is set, else Ulgurji 1.
  const getDefaultPrice = useCallback((
    variant, partner = isPartnerSale, transfer = isTransferPrice, wholesale2 = wholesale2On,
  ) => {
    if (partner) {
      if (wholesale2 && Number(variant.price_min) > 0) return Number(variant.price_min);
      return Number(variant.price_partner || variant.price_recommended || 0);
    }
    const transferPrice = transfer ? transferPriceOf(variant) : null;
    if (transferPrice !== null) return transferPrice;
    return Number(variant.price_recommended || 0);
  }, [isPartnerSale, isTransferPrice, wholesale2On]);

  const priceLabelOf = (variant) => {
    if (!isPartnerSale) return 'Sotuv narxi';
    return wholesale2On && Number(variant.price_min) > 0 ? 'Ulgurji 2' : 'Ulgurji 1';
  };

  const getItemEffectivePrice = useCallback((item) => {
    if (item.customPrice !== undefined && item.customPrice !== '') {
      return Number(item.customPrice);
    }
    return getDefaultPrice(item.variant, isPartnerSale, isTransferPrice);
  }, [getDefaultPrice, isPartnerSale, isTransferPrice]);

  // Changes to the cart go through here, except keystrokes in a quantity or price field. A cart
  // emptied line by line drops the receipt discount, as a cleared one does.
  const changeCart = useCallback((update) => {
    let emptied = false;
    setCart((prev) => {
      const next = typeof update === 'function' ? update(prev) : update;
      emptied = prev.length > 0 && next.length === 0;
      return next;
    });
    if (emptied) resetReceiptDiscount();
  }, [setCart, resetReceiptDiscount]);

  useEffect(() => {
    const controller = new AbortController();
    catalogApi.getCategories().then((res) => {
      if (!controller.signal.aborted) setCategories(res.results || res);
    }).catch(() => {});
    return () => controller.abort();
  }, [activeTenant?.id]);

  // The help button floats just above the cart's totals; discounts make them taller, so the
  // till says how far from the bottom of the window they start (null: not pinned there).
  const cartFooterRef = useRef(null);
  useEffect(() => {
    const node = cartFooterRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const publish = () => {
      const box = node.getBoundingClientRect();
      const pinned = box.height > 0 && box.bottom <= window.innerHeight + 2;
      window.dispatchEvent(new CustomEvent('ilbi:pos-cart-footer', { detail: pinned ? Math.round(window.innerHeight - box.top) : null }));
    };
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    window.addEventListener('resize', publish);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publish);
      window.dispatchEvent(new CustomEvent('ilbi:pos-cart-footer', { detail: null }));
    };
  }, []);

  // Whether this user may give a discount, and up to what percent of a line. An offline
  // desktop register cannot ask; it then goes by the user's permission, and its own server
  // checks the limit the cloud last sent it.
  useEffect(() => {
    const controller = new AbortController();
    const tenant = activeTenant?.id;
    salesApi.getPosSettings({ signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setPosPolicy({ tenantId: tenant, data });
    }).catch(() => {});
    return () => controller.abort();
  }, [activeTenant?.id]);
  const policy = String(posPolicy.tenantId) === String(activeTenant?.id) && posPolicy.data && 'can_give_discount' in posPolicy.data
    ? posPolicy.data : null;
  const canDiscount = policy ? Boolean(policy.can_give_discount) : can('sales.give_discount');
  const discountLimit = policy?.discount_limit_percent ?? null;
  const canSellUsd = policy && 'can_sell_in_usd' in policy ? Boolean(policy.can_sell_in_usd) : can('sales.sell_in_usd');

  useEffect(() => {
    if (productError) toast.error(productError.message || 'Tovarlarni yuklab bo‘lmadi.');
  }, [productError, toast]);

  const paginatedVariants = variants;

  const handleCategorySelect = (catId) => {
    setSelectedCategory(catId);
  };

  const handleSearchChange = (e) => {
    setSearchQuery(e.target.value);
  };

  const addToCart = useCallback((shown, amount = 1) => {
    const variant = usdMode ? usdVariant(shown, usdSaleRate) : shown;
    const available = Number(variant.stock_quantity ?? 0);
    if (available <= 0) {
      toast.warning(`"${variant.product_name || variant.name || 'Ushbu tovar'}" bazada tugagan! (Ombordagi qoldiq: 0)`);
      return false;
    }
    const initialPrice = getDefaultPrice(variant, isPartnerSale, isTransferPrice);
    let success = true;
    changeCart((prev) => {
      const existing = prev.find((item) => item.variant.id === variant.id);
      if (!existing && amount > available) {
        toast.warning(`"${variant.product_name || variant.name || 'Tovar'}" omborda faqat ${available} ${variant.unit || ''} mavjud!`);
        success = false;
        return prev;
      }
      if (existing) {
        const currentQty = Number(existing.quantity) || 0;
        if (currentQty + amount > available) {
          toast.warning(`"${variant.product_name || variant.name || 'Tovar'}" omborda faqat ${available} ta mavjud!`);
          success = false;
          return prev;
        }
        return prev.map((item) =>
          item.variant.id === variant.id
            ? { ...item, quantity: addQuantity(currentQty, amount) }
            : item
        );
      }
      return [...prev, { variant, quantity: amount, customPrice: initialPrice }];
    });
    return success;
  }, [changeCart, getDefaultPrice, isPartnerSale, isTransferPrice, toast, usdMode, usdSaleRate]);

  const updateQuantity = (variantId, delta) => {
    changeCart((prev) =>
      prev
        .map((item) => {
          if (item.variant.id === variantId) {
            const currentQty = Number(item.quantity) || 0;
            const newQty = currentQty + delta;
            const available = Number(item.variant.stock_quantity ?? 0);
            if (delta > 0 && available > 0 && newQty > available) {
              toast.warning(`Omborda faqat ${available} ta mavjud!`);
              return item;
            }
            return newQty > 0 ? { ...item, quantity: newQty } : null;
          }
          return item;
        })
        .filter(Boolean)
    );
  };

  // Keystrokes change the cart directly; the settled value on leaving the field is remembered.
  const updateItemQuantity = (variantId, newQty, settled = false) => {
    (settled ? changeCart : setCart)((prev) =>
      prev.map((item) => {
        if (item.variant.id === variantId) {
          const available = Number(item.variant.stock_quantity ?? 0);
          if (newQty !== '' && !isNaN(newQty)) {
            const num = Number(newQty);
            if (num > available && available > 0) {
              toast.warning(`Omborda faqat ${available} ta mavjud!`);
            }
          }
          return { ...item, quantity: newQty };
        }
        return item;
      })
    );
  };

  const updateItemPrice = (variantId, newPrice) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.variant.id === variantId) {
          return { ...item, customPrice: newPrice };
        }
        return item;
      })
    );
  };

  // A line's own discount ({ kind, value }), or null to take it off.
  const setItemDiscount = (variantId, discount) => {
    setCart((prev) => prev.map((item) => (item.variant.id === variantId ? { ...item, discount } : item)));
  };

  // A promotion's suggestion (F-11): add the units that make the gift, or the gift itself. A gift
  // that is not in the cart yet is looked up in the catalog first.
  const addHintedUnits = async (hint) => {
    let variant = cart.find((item) => item.variant.id === hint.variant)?.variant;
    if (!variant) {
      try {
        const data = await catalogApi.getVariants({ ids: String(hint.variant) });
        variant = (Array.isArray(data) ? data : data.results || []).find((row) => row.id === hint.variant);
      } catch (error) {
        toast.error(error.message || 'Sovg‘a tovarni topib bo‘lmadi.');
        return;
      }
      if (!variant) {
        toast.warning('Sovg‘a tovar katalogda topilmadi yoki arxivda.');
        return;
      }
    }
    const available = Number(variant.stock_quantity ?? 0);
    const inCart = Number(cart.find((item) => item.variant.id === variant.id)?.quantity) || 0;
    const next = Math.min(inCart + hint.quantity, available);
    if (next <= inCart) {
      toast.warning(`"${variant.product_name || variant.name || 'Tovar'}" omborda yetarli emas.`);
      return;
    }
    changeCart((prev) => (prev.some((item) => item.variant.id === variant.id)
      ? prev.map((item) => (item.variant.id === variant.id ? { ...item, quantity: next } : item))
      : [...prev, { variant, quantity: next, customPrice: getDefaultPrice(variant, isPartnerSale, isTransferPrice) }]));
    toast.success(`"${variant.product_name || variant.name}" savatga qo‘shildi`);
  };

  // Lines still at the old mode's price follow the new mode; a price typed by hand stays.
  const switchPriceMode = (nextPartner, nextTransfer, nextWholesale2 = false) => {
    const wholesale2 = Boolean(nextPartner && nextWholesale2 && canWholesale2);
    setIsPartnerSale(nextPartner);
    setIsTransferPrice(nextTransfer);
    setIsWholesale2(wholesale2);
    changeCart((prev) =>
      prev.map((item) => {
        const oldDefault = getDefaultPrice(item.variant, isPartnerSale, isTransferPrice, wholesale2On);
        if (Number(item.customPrice) === oldDefault || item.customPrice === undefined) {
          return { ...item, customPrice: getDefaultPrice(item.variant, nextPartner, nextTransfer, wholesale2) };
        }
        return item;
      })
    );
  };
  const togglePartnerSale = () => switchPriceMode(!isPartnerSale, false);
  const toggleWholesale2 = () => switchPriceMode(true, false, !wholesale2On);

  // The USD sale: the cart's prices go to dollars at the shop's rate, and back when it is
  // turned off. It ends by itself with the sale or a cleared cart.
  const toggleUsdSale = () => {
    if (!usdMode) {
      if (!canSellUsd) {
        toast.warning('USD savdo qilishga ruxsatingiz yo‘q. Do‘kon egasidan «USD’da sotish» ruxsatini so‘rang.');
        return;
      }
      if (!(usdRate > 0)) {
        toast.warning('Do‘kon kursi belgilanmagan: Xizmatlar va sozlamalar → Valyuta kursi.');
        return;
      }
    }
    const rate = usdMode ? usdSaleRate : usdRate;
    const on = !usdMode;
    setCart((prev) => switchCart(prev, { on, rate, defaultPrice: (variant) => getDefaultPrice(variant) }));
    setReceiptDiscount((prev) => switchReceiptDiscount(prev, { on, rate }));
    resetPaidUZS();
    resetMixedParts();
    if (on) setUsdSale({ rate });
    else resetUsdSale();
  };
  const toggleTransferPrice = () => switchPriceMode(false, !isTransferPrice);

  const removeFromCart = (variantId) => {
    changeCart((prev) => prev.filter((item) => item.variant.id !== variantId));
  };

  const handleClearCart = async () => {
    if (cart.length === 0) return;
    const isConfirmed = await confirm({
      title: 'Savatni tozalash',
      message: 'Savatdagi barcha tovarlarni o‘chirmoqchimisiz?',
      confirmText: 'Ha, tozalash',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
    if (isConfirmed) {
      resetCart();
      resetReceiptDiscount();
      resetUsdSale();
      resetPaymentMethod();
      resetMixedParts();
      resetPaidUZS();
      resetPaidUSD();
      resetCounterpartySearch();
      resetCounterpartyRow();
      resetCounterparty();
      resetNewCustomer();
      toast.info('Savat tozalandi');
    }
  };

  // The receipt's lines: every line in a USD sale (all priced in dollars), else the so'm ones.
  const cartUZS = useMemo(
    () => (dollarReceipt ? cart : cart.filter((item) => item.variant.currency === 'UZS' || !item.variant.currency)),
    [cart, dollarReceipt]
  );
  const cartUSD = useMemo(
    () => (dollarReceipt ? [] : cart.filter((item) => item.variant.currency === 'USD')),
    [cart, dollarReceipt]
  );
  const hasUZS = cartUZS.length > 0;
  const hasUSD = cartUSD.length > 0;
  const isSplitCheckout = hasUZS && hasUSD;

  // Promotions (F-11): the server says what the cart gets. The till asks only while some
  // promotion runs (or after the server said they changed), never for a partner or B2B sale.
  const [promotionsSeen, setPromotionsSeen] = useState(false);
  const isB2BCustomer = Boolean(selectedCounterpartyRow?.target_tenant || selectedCounterpartyRow?.target_tenant_name);
  const promotionsOn = (Number(policy?.promotions_running) > 0 || promotionsSeen) && !isPartnerSale && !isB2BCustomer && !dollarReceipt;
  const promotionCart = useMemo(
    () => cartQuery(cartUZS.map((item) => ({
      key: item.variant.id, quantity: item.quantity === '' ? '0' : item.quantity, price: getItemEffectivePrice(item),
    }))),
    [cartUZS, getItemEffectivePrice]
  );
  const promotion = usePromotionQuote(promotionCart, promotionsOn, activeTenant?.id);
  const shownPromotions = promotionsOn ? promotion.shown : null;
  const promoOffs = useMemo(() => quoteOffs(shownPromotions), [shownPromotions]);
  const promoLines = useMemo(() => quoteLines(shownPromotions), [shownPromotions]);
  const promoHints = useMemo(() => quoteHints(shownPromotions), [shownPromotions]);
  const linesWithOffs = useCallback((offs) => cartUZS.map((item) => ({
    key: item.variant.id,
    label: cartLineLabel(item.variant),
    quantity: item.quantity === '' ? '0' : item.quantity,
    price: getItemEffectivePrice(item),
    discount: item.discount || null,
    promoOff: offs.get(item.variant.id) || 0,
  })), [cartUZS, getItemEffectivePrice]);

  // The cart as the server will count it: promotions, then discounts, VAT included (F-03).
  const discountLines = useMemo(() => linesWithOffs(promoOffs), [linesWithOffs, promoOffs]);
  // A receipt discount is for a receipt in one currency: a cart split into a so'm and a dollar
  // receipt takes line discounts only.
  const activeReceiptDiscount = cartUZS.length > 0 && cartUSD.length === 0 ? receiptDiscount : null;
  const discountPlan = useMemo(
    () => planCart(discountLines, activeReceiptDiscount, receiptSettings || {}, discountLimit, mainCurrency),
    [discountLines, activeReceiptDiscount, receiptSettings, discountLimit, mainCurrency]
  );
  const cartTotalUZS = discountPlan.total;
  // What the promotions saved the customer (VAT included), as the till shows it now.
  const promotionAmount = cartUZS.length > 0 ? Number(shownPromotions?.amount) || 0 : 0;
  const beforeDeductions = Math.round((discountPlan.totalBefore + promotionAmount) * 100) / 100;
  const deductionsLabel = promotionAmount > 0 && discountPlan.saved.amount > 0
    ? 'Aksiya va chegirmasiz' : promotionAmount > 0 ? 'Aksiyasiz' : 'Chegirmasiz';
  const isMixed = paymentMethod === 'MIXED';
  // Bonus points (F-10): the server says what this customer may pay with on this receipt.
  // Asked only while some tier runs or they already have points, never for a partner or
  // B2B sale, and never without the "Bonus ball bilan to‘lash" permission.
  const bonusAllowed = Boolean(policy ? policy.can_use_bonus : can('sales.use_bonus'))
    && !isPartnerSale && !isB2BCustomer && !dollarReceipt && !isSplitCheckout;
  const bonusCustomerId = selectedCounterparty ? parseInt(selectedCounterparty, 10) : null;
  const bonusCard = useBonusCustomer(bonusCustomerId, cartTotalUZS, bonusAllowed && checkoutOpen);
  const maxBonus = bonusAllowed ? bonusCard.card.spendable : 0;
  // Whether the shop gives points at all comes from the till's own settings, so the window
  // can say "choose a customer" before there is a card to read it from.
  const bonusRulesRunning = Number(policy?.bonus_rules_running) || bonusCard.card.rulesRunning;
  const mixedPlan = useMemo(
    () => mixedPaymentPlan(mixedParts, cartTotalUZS, maxBonus, dollarReceipt ? '$' : 'so‘m'),
    [mixedParts, cartTotalUZS, maxBonus, dollarReceipt]
  );
  // Credit needs a customer, whether the whole receipt or a part of it is on credit.
  const creditAmount = paymentMethod === 'DEBT' ? cartTotalUZS : isMixed ? mixedPlan.debt : 0;
  const needsCustomer = creditAmount > 0 || paymentMethod === 'DEBT';
  const customerChosen = Boolean(selectedCounterparty || newCustomer);
  const chooseCustomer = (customer) => {
    setSelectedCounterparty(customer?.id || '');
    setSelectedCounterpartyRow(customer);
    setDebtDueDate(customer?.debt_due_date || '');
    if (customer) resetNewCustomer();
  };

  // The dollar receipt next to a so'm one: its lines with their own discounts, VAT as the server counts it.
  const usdPlan = useMemo(
    () => planCart(cartUSD.map((item) => ({
      key: item.variant.id,
      label: cartLineLabel(item.variant),
      quantity: item.quantity === '' ? '0' : item.quantity,
      price: getItemEffectivePrice(item),
      discount: item.discount || null,
      promoOff: 0,
    })), null, receiptSettings || {}, discountLimit, 'USD'),
    [cartUSD, getItemEffectivePrice, receiptSettings, discountLimit]
  );
  const cartTotalUSD = usdPlan.total;

  const totalCartQty = useMemo(
    () => cart.reduce((a, b) => a + (Number(b.quantity) || 0), 0),
    [cart]
  );

  const changeDueUZS = useMemo(
    () => Math.max(0, parseFloat(paidAmountUZS || 0) - cartTotalUZS),
    [paidAmountUZS, cartTotalUZS]
  );
  const changeDueUSD = useMemo(
    () => Math.max(0, parseFloat(paidAmountUSD || 0) - cartTotalUSD),
    [paidAmountUSD, cartTotalUSD]
  );

  const hasStockError = useMemo(
    () =>
      cart.some((item) => {
        const available = Number(item.variant.stock_quantity ?? 0);
        const qty = Number(item.quantity) || 0;
        return available <= 0 || qty > available;
      }),
    [cart]
  );

  const expiredCartItems = cart.flatMap(item => {
    const variant = checkoutVariants.find(v => v.id === item.variant.id) || variants.find(v => v.id === item.variant.id) || item.variant;
    return (variant.expired_batches || []).length ? [{ variant, batches: variant.expired_batches }] : [];
  });

  // Open Checkout
  const handleOpenCheckout = async () => {
    if (cart.length === 0) {
      toast.warning('Savat bo‘sh, tovar tanlang');
      return;
    }

    if (usdMode && usdRate > 0 && usdRate !== usdSaleRate) {
      toast.error(`Do‘kon kursi o‘zgardi (1 USD = ${formatNumber(usdRate)} UZS). «USD savdo»ni o‘chirib, qayta yoqing.`);
      return;
    }

    let currentVariants;
    let checkoutSettings;
    const checkingTenantId = activeTenant?.id;
    try {
      const tenantData = await tenantApi.getCurrentTenant();
      if (String(checkingTenantId) !== String(previousTenantId.current)) return;
      if (tenantData.sales_block_reason) {
        toast.error(tenantData.sales_block_reason);
        return;
      }
      checkoutSettings = tenantData.receipt_settings || {};
      setCheckoutSettingsSnapshot({ tenantId: checkingTenantId, settings: checkoutSettings });
      const data = await catalogApi.getVariants({ ids: cart.map(item => item.variant.id).join(',') });
      if (String(checkingTenantId) !== String(previousTenantId.current)) return;
      currentVariants = Array.isArray(data) ? data : data.results || [];
      setCheckoutVariants(currentVariants);
    } catch (error) {
      toast.error(error.message || 'Joriy ombor qoldig‘ini tekshirib bo‘lmadi.');
      return;
    }
    // Refresh both stock and expiry information before taking payment.
    for (const item of cart) {
      const currentVariant = currentVariants.find(variant => variant.id === item.variant.id);
      const available = Number(currentVariant?.stock_quantity ?? 0);
      const qty = Number(item.quantity) || 0;
      if (available <= 0) {
        toast.error(`"${item.variant.product_name || item.variant.name || 'Tovar'}" bazada tugagan (qoldiq: 0). Sotuv qilish uchun savatdan o‘chiring.`);
        return;
      }
      if (qty > available) {
        toast.error(`"${item.variant.product_name || item.variant.name || 'Tovar'}" uchun omborda yetarli qoldiq yo‘q (Mavjud: ${available}, Savatda: ${qty}).`);
        return;
      }
      if (countsPieces(item.variant.unit) && !Number.isInteger(qty)) {
        toast.error(`"${item.variant.product_name || item.variant.name || 'Tovar'}" dona bilan sotiladi: miqdor butun son bo‘lishi kerak.`);
        return;
      }
    }

    let checkoutLines = discountLines;
    if (promotionsOn) {
      const fresh = await promotion.refresh();
      if (String(checkingTenantId) !== String(previousTenantId.current)) return;
      if (fresh) checkoutLines = linesWithOffs(quoteOffs(fresh));
    }
    const refreshedPlan = planCart(checkoutLines, activeReceiptDiscount, checkoutSettings, discountLimit, mainCurrency);
    if (refreshedPlan.problem) {
      toast.error(refreshedPlan.problem.message);
      return;
    }
    const refreshedTotal = refreshedPlan.total;
    if (paidAmountUZS === '') setPaidAmountUZS(refreshedTotal > 0 ? String(refreshedTotal) : '');
    if (paidAmountUSD === '') setPaidAmountUSD(cartTotalUSD > 0 ? String(cartTotalUSD) : '');
    setCheckoutOpen(true);
  };

  // Resolve scanner codes against the whole catalog, including other pages.
  const lookupAndAdd = async (code, allowName = false) => {
    const q = code.trim();
    if (!q) return;
    const tenantId = activeTenant?.id;
    try {
      const data = await catalogApi.getVariants({ lookup: q, page: 1, page_size: 2 });
      let match = data.results[0];
      if (!match && allowName) {
        const found = await catalogApi.getVariants({ search: q, page: 1, page_size: 2 });
        if (found.count === 1) match = found.results[0];
      }
      if (String(tenantId) !== String(previousTenantId.current)) return;
      // F-07: a label scale's barcode brings the weight with it.
      const weighed = match ? scaleQuantityOf(match) : null;
      if (match && addToCart(match, weighed ?? 1)) {
        setSearchQuery('');
        toast.success(weighed
          ? `"${match.product_name}" ${formatNumber(weighed, 3)} kg savatga qo‘shildi`
          : `"${match.product_name}" savatga qo‘shildi`);
      } else if (!match) {
        setSearchQuery(code);
        toast.info(`"${code}" kodi bo‘yicha tovar topilmadi`);
      }
    } catch (error) {
      toast.error(error.message || 'Tovarni qidirib bo‘lmadi.');
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (searchQuery.trim()) lookupAndAdd(searchQuery, true);
    else if (cart.length > 0) handleOpenCheckout();
  };

  const handleCameraBarcodeScan = (code) => lookupAndAdd(code);

  // A credit sale the server refused because of the customer's limit (F-30): an allowed user
  // may confirm it, anyone else is told who can.
  const confirmOverLimit = async (err) => {
    const figures = err.data.debt_limit;
    const customer = selectedCounterpartyRow?.name || 'Mijoz';
    const description = <DebtLimitFigures figures={figures} />;
    if (!figures.can_override) {
      await showAlert({
        title: 'Nasiya limiti yetmaydi',
        message: `${customer} uchun bu nasiya limitdan oshadi. Limitdan oshirishni faqat qarz limitiga ruxsati bor xodim (masalan, do‘kon egasi) tasdiqlay oladi. Boshqa to‘lov turini tanlang yoki savatni kamaytiring.`,
        description,
        type: 'warning',
      });
      return false;
    }
    return confirm({
      title: 'Nasiya limitidan oshadi',
      message: `${customer} uchun bu nasiya limitdan oshadi. Baribir nasiyaga berasizmi? Tasdig‘ingiz audit jurnaliga yoziladi.`,
      description,
      confirmText: 'Baribir nasiyaga berish',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
  };

  // Complete Sale
  const handleConfirmSale = async (e) => {
    e.preventDefault();
    if (isMixed && isSplitCheckout) {
      toast.error('Aralash to‘lov bitta valyutadagi chek uchun: dollar va so‘mdagi tovarlarni alohida soting yoki «USD savdo»ni yoqing.');
      return;
    }
    if (usdMode && isB2BCustomer) {
      toast.error('Boshqa do‘konga (B2B) savdo USD rejimida qilinmaydi.');
      return;
    }
    if (usdPlan.problem) {
      toast.error(usdPlan.problem.message);
      return;
    }
    if (isMixed && mixedPlan.problem) {
      toast.error(`Aralash to‘lov: ${mixedPlan.problem}`);
      return;
    }
    if (needsCustomer && !customerChosen) {
      toast.warning('Nasiya uchun kontragent (mijoz)ni tanlash majburiy');
      return;
    }
    const customerProblem = newCustomerProblem(newCustomer);
    if (customerProblem) {
      toast.warning(customerProblem);
      return;
    }
    if (isMixed && (selectedCounterpartyRow?.target_tenant || selectedCounterpartyRow?.target_tenant_name)) {
      toast.error('B2B savdo bitta to‘lov turida rasmiylashtiriladi.');
      return;
    }
    if (discountPlan.problem) {
      toast.error(discountPlan.problem.message);
      return;
    }
    // The server takes no discount on a sale to another shop (B2B): say so before asking it.
    if ((selectedCounterpartyRow?.target_tenant || selectedCounterpartyRow?.target_tenant_name) && discountPlan.saved.amount > 0) {
      toast.error('B2B savdoda chegirma berilmaydi: narxni do‘konlar o‘zaro kelishadi. Chegirmani olib tashlang.');
      return;
    }

    // Stock check before submitting
    for (const item of cart) {
      const available = Number(item.variant.stock_quantity ?? 0);
      const qty = Number(item.quantity) || 0;
      if (available <= 0) {
        toast.error(`"${item.variant.product_name || item.variant.name || 'Tovar'}" bazada tugagan (qoldiq: 0).`);
        return;
      }
      if (qty > available) {
        toast.error(`"${item.variant.product_name || item.variant.name || 'Tovar'}" uchun omborda yetarli qoldiq yo‘q (Mavjud: ${available}, Savatda: ${qty}).`);
        return;
      }
    }

    setSubmittingSale(true);
    try {
      if (!receiptSettings) throw new Error('Soliq sozlamalarini yuklash uchun to‘lov oynasini qayta oching.');
      // The promotions the cashier saw, for this very cart: asked again if the cart changed since.
      let promotionClaim = [];
      if (promotionsOn) {
        const current = promotion.ready ? promotion.quote : await promotion.refresh();
        promotionClaim = current?.claim || [];
        if (current && (current.off || '0.00') !== (shownPromotions?.off || '0.00')) {
          toast.warning('Aksiyalar yangilandi: yangi summani tekshirib, qayta tasdiqlang.');
          return;
        }
      }
      const salePayload = {
        expected_tax_settings: taxExpectation(receiptSettings),
        payment_type: paymentMethod.toLowerCase(), // 'cash' | 'card' | 'debt' | 'mixed'
        ...(isMixed ? { payments: mixedPlan.payload } : {}),
        is_partner_sale: isPartnerSale,
        ...(wholesale2On ? { wholesale2: true } : {}),
        ...(usdMode ? { currency: 'USD', usd_rate: String(usdSaleRate) } : {}),
        counterparty_id: selectedCounterparty ? parseInt(selectedCounterparty, 10) : null,
        ...(newCustomer ? { new_customer: newCustomerPayload(newCustomer) } : {}),
        ...(creditAmount > 0 ? { debt_due_date: debtDueDate || null } : {}),
        items: cart.map((i) => {
          const discount = discountPayload(i.discount);
          return {
            product_variant_id: i.variant.id,
            quantity: Number(i.quantity),
            unit_price: getItemEffectivePrice(i),
            ...(discount ? { discount } : {}),
          };
        }),
      };
      const receiptDiscountBody = discountPayload(activeReceiptDiscount);
      if (receiptDiscountBody) salePayload.discount = receiptDiscountBody;
      // F-11: what the till showed ([] when none). The server checks it against its own count.
      salePayload.promotions = promotionClaim;

      salePayload.idempotency_key = getOrCreateRequestKey(checkoutStorageKey, salePayload);
      let res;
      try {
        res = await salesApi.createSale(salePayload);
      } catch (err) {
        if (isPromotionsChanged(err)) {
          // A promotion started, ended or changed meanwhile: show the new figures and let the
          // cashier confirm them. Nothing was saved.
          setPromotionsSeen(true);
          promotion.accept(err.data.promotions);
          toast.warning(err.data.detail || 'Aksiyalar o‘zgardi: yangi summani tekshirib, qayta tasdiqlang.');
          return;
        }
        if (!isDebtLimitError(err)) throw err;
        // Past the customer's credit limit. The confirmation goes with the same key: the
        // refused attempt saved nothing, and the server leaves the flag out of the cart.
        if (!await confirmOverLimit(err)) return;
        res = await salesApi.createSale({ ...salePayload, allow_over_limit: true });
      }
      const salesList = Array.isArray(res) ? res : [res];
      localStore.removeItem(checkoutStorageKey);
      setCompletedSales(salesList);
      resetCart();
      resetReceiptDiscount();
      resetUsdSale();
      resetPaymentMethod();
      resetMixedParts();
      resetPaidUZS();
      resetPaidUSD();
      resetCounterpartySearch();
      resetCounterpartyRow();
      resetCounterparty();
      resetNewCustomer();
      resetDebtDueDate();
      setMobileTab('catalog');
      loadVariants();
      setCheckoutOpen(false);
      setReceiptOpen(true);
      toast.success('Sotuv muvaffaqiyatli amalga oshirildi!');
      const savedName = newCustomer && salesList[0]?.counterparty_name;
      if (savedName) {
        // A number the base already had puts the receipt on its customer.
        toast.success(savedName === newCustomerName(newCustomer)
          ? `Mijoz bazaga saqlandi: ${savedName}` : `Chek bazadagi mijoz nomiga yozildi: ${savedName}`);
      }
      window.dispatchEvent(new CustomEvent('shift_status_changed'));
      window.dispatchEvent(new CustomEvent('refresh_notifications'));
    } catch (err) {
      toast.error(err.message || 'Sotuvni saqlashda xatolik yuz berdi');
    } finally {
      setSubmittingSale(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        gap: isMobile ? 12 : 20,
        height: isMobile ? 'auto' : 'calc(100vh - 120px)',
        minHeight: isMobile ? 'calc(100dvh - 130px)' : undefined,
        width: '100%',
        maxWidth: '100%',
      }}
    >
      {/* Mobile Mode Segmented Switcher */}
      {isMobile && (
        <div
          style={{
            display: 'flex',
            gap: 6,
            background: 'var(--bg-card)',
            padding: 4,
            borderRadius: 12,
            border: '1px solid var(--border-card)',
            width: '100%',
            boxSizing: 'border-box',
          }}
        >
          <button
            type="button"
            onClick={() => setMobileTab('catalog')}
            style={{
              flex: 1,
              padding: '9px 12px',
              borderRadius: 8,
              border: 'none',
              background: mobileTab === 'catalog' ? 'var(--primary)' : 'transparent',
              color: mobileTab === 'catalog' ? 'var(--text-on-primary)' : 'var(--text-secondary)',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              transition: 'all 0.15s ease',
            }}
          >
            <Package size={16} />
            <span>Katalog</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('cart')}
            style={{
              flex: 1,
              padding: '9px 12px',
              borderRadius: 8,
              border: 'none',
              background: mobileTab === 'cart' ? 'var(--primary)' : 'transparent',
              color: mobileTab === 'cart' ? 'var(--text-on-primary)' : 'var(--text-secondary)',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              transition: 'all 0.15s ease',
            }}
          >
            <ShoppingBag size={16} />
            <span>Savat</span>
            <span
              style={{
                fontSize: 11,
                padding: '1px 6px',
                borderRadius: 999,
                background: mobileTab === 'cart' ? 'var(--text-on-primary)' : 'var(--primary)',
                color: mobileTab === 'cart' ? 'var(--primary)' : 'var(--text-on-primary)',
                fontWeight: 800,
              }}
            >
              {totalCartQty}
            </span>
          </button>
        </div>
      )}

      {/* Left Column: Catalog & Quick Select */}
      {(!isMobile || mobileTab === 'catalog') && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, width: '100%' }}>
          {salesBlockReason && (
            <div
              role="alert"
              style={{
                display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 14px', borderRadius: 12,
                border: '1px solid rgba(var(--danger-rgb), 0.3)', background: 'rgba(var(--danger-rgb), 0.08)',
                color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.45,
              }}
            >
              <AlertTriangle size={18} color="var(--accent-rose)" style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>Bu do‘konda savdo hali yopiq.</strong> {salesBlockReason}
              </div>
            </div>
          )}
          {/* Top Controls: Search Bar & Action Buttons. The search keeps room for the
              scanner text: when the buttons do not fit beside it (narrow window, open
              sidebar), they move to their own line instead of squeezing the search. */}
          <div style={{ display: 'flex', gap: isMobile ? 8 : 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: isMobile ? '1 1 100%' : '1 1 340px', minWidth: 0, position: 'relative' }}>
              <Search
                size={18}
                color="var(--text-muted)"
                style={{ position: 'absolute', left: 14, top: 12 }}
              />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Shtrix-kod, SKU yoki tovar nomini yozing..."
                value={searchQuery}
                onChange={handleSearchChange}
                onKeyDown={handleSearchKeyDown}
                style={{
                  width: '100%',
                  padding: '11px 14px 11px 42px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-card)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-primary)',
                  fontSize: 14,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', width: isMobile ? '100%' : 'auto', flex: isMobile ? '1 1 100%' : '0 1 auto' }}>
              {/* Camera Barcode Scanner Button */}
              <button
                type="button"
                onClick={() => setCameraScannerOpen(true)}
                title="Telefon / qurilma kamerasi orqali shtrix-kod skanerlash"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '10px 14px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-card)',
                  background: 'var(--bg-input)',
                  color: 'var(--primary)',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: 13,
                  whiteSpace: 'nowrap',
                  flex: isMobile ? 1 : 'none',
                  transition: 'all 0.15s ease',
                }}
              >
                <Camera size={16} />
                <span>Kamera</span>
              </button>

              {/* Ulgurji 1: the wholesale price for the whole cart */}
              <button
                type="button"
                onClick={togglePartnerSale}
                data-testid="pos-wholesale1"
                aria-pressed={isPartnerSale}
                style={{
                  padding: '10px 14px',
                  borderRadius: 'var(--radius-sm)',
                  border: isPartnerSale
                    ? '1px solid var(--accent-emerald)'
                    : '1px solid var(--border-subtle)',
                  background: isPartnerSale
                    ? 'rgba(var(--success-rgb), 0.15)'
                    : 'rgba(255, 255, 255, 0.04)',
                  color: isPartnerSale ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                  fontSize: 13,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  cursor: 'pointer',
                  flex: isMobile ? 1 : 'none',
                  boxShadow: isPartnerSale ? '0 0 15px rgba(var(--success-rgb), 0.3)' : 'none',
                  transition: 'all var(--transition-fast)',
                  whiteSpace: 'nowrap',
                }}
              >
                <Zap size={16} />
                <span>Ulgurji 1</span>
                <div
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: isPartnerSale ? 'var(--accent-emerald)' : 'var(--text-muted)',
                  }}
                />
              </button>

              {/* Ulgurji 2, the cheapest wholesale price: only inside Ulgurji 1 and only for those
                  allowed to see it; anyone else never sees the button. */}
              {isPartnerSale && canWholesale2 && (
                <button
                  type="button"
                  onClick={toggleWholesale2}
                  data-testid="pos-wholesale2"
                  aria-pressed={wholesale2On}
                  title="Eng arzon ulgurji narx. Tovarda Ulgurji 2 bo‘lmasa, Ulgurji 1 qoladi."
                  className="btn btn-secondary"
                  style={{
                    borderColor: wholesale2On ? 'var(--accent-emerald)' : undefined,
                    color: wholesale2On ? 'var(--accent-emerald)' : undefined,
                    fontWeight: 700,
                    flex: isMobile ? 1 : 'none',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>Ulgurji 2</span>
                </button>
              )}

              {/* F-28: the product cards' bank-transfer price */}
              <button
                type="button"
                onClick={toggleTransferPrice}
                data-testid="pos-transfer-price"
                aria-pressed={isTransferPrice}
                title="Bank orqali to‘laydigan mijoz uchun: tovar kartasidagi o‘tkazma narxi. Kartada narx bo‘lmasa, oddiy narx qoladi."
                className="btn btn-secondary"
                style={{
                  borderColor: isTransferPrice ? 'var(--primary)' : undefined,
                  color: isTransferPrice ? 'var(--primary)' : undefined,
                  fontWeight: 700,
                  flex: isMobile ? 1 : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  whiteSpace: 'nowrap',
                }}
              >
                <Landmark size={16} />
                <span>O‘tkazma narxi</span>
              </button>

              {/* The USD sale: this receipt in dollars at the shop's rate, until the sale ends. */}
              {(canSellUsd || usdMode) && (
                <button
                  type="button"
                  onClick={toggleUsdSale}
                  data-testid="pos-usd-sale"
                  aria-pressed={usdMode}
                  title={`Shu savdo dollarda: narxlar do‘kon kursida (1 USD = ${usdRate > 0 ? formatNumber(usdRate) : '—'} UZS) dollarga aylanadi; chek, to‘lov va nasiya dollarda yoziladi. Savdo tugagach kassa so‘mga qaytadi.`}
                  className="btn btn-secondary"
                  style={{
                    borderColor: usdMode ? 'var(--accent-emerald)' : undefined,
                    color: usdMode ? 'var(--accent-emerald)' : undefined,
                    fontWeight: 700,
                    flex: isMobile ? 1 : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <DollarSign size={16} />
                  <span>USD savdo</span>
                </button>
              )}

              {/* USD Calculator Button */}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setUsdCalculatorOpen((open) => !open)}
                style={{
                  borderColor: usdCalculatorOpen ? 'var(--primary)' : undefined,
                  color: usdCalculatorOpen ? 'var(--primary)' : undefined,
                  flex: isMobile ? 1 : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '10px 12px',
                  fontSize: 13,
                  whiteSpace: 'nowrap',
                }}
              >
                <Banknote size={16} />
                <span>USD</span>
              </button>
            </div>
          </div>

        {usdCalculatorOpen && (() => {
          const usdAmount = parseFloat(String(usdCalculatorAmount || '').replace(/\s/g, '')) || 0;
          const saleTotal = parseFloat(String(usdCalculatorSaleTotalUzs || '').replace(/\s/g, '')) || 0;
          const effectiveSaleTotal = saleTotal > 0 ? saleTotal : (cartTotalUZS > 0 ? cartTotalUZS : 0);
          const usdValueUzs = Math.round(usdAmount * usdRate);
          const changeUzs = usdValueUzs - effectiveSaleTotal;

          return (
            <section
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-card)',
                background: 'var(--bg-card)',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.06)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              {/* Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(var(--primary-rgb), 0.12)', color: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Banknote size={16} />
                  </div>
                  <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
                    Valyuta (USD) Hisob-kitob Kalkulyatori
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div
                    style={{
                      padding: '3px 10px',
                      borderRadius: 20,
                      background: 'rgba(var(--success-rgb), 0.12)',
                      border: '1px solid rgba(var(--success-rgb), 0.25)',
                      color: 'var(--accent-emerald)',
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    1 USD = {usdRate > 0 ? formatNumber(usdRate) : '—'} UZS
                  </div>

                  <button
                    type="button"
                    onClick={() => setUsdCalculatorOpen(false)}
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center' }}
                    title="Yopish"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              {/* Inputs Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {/* 1. Hisob / Savat Summasi (UZS) */}
                <div style={{ background: 'var(--bg-input)', padding: 10, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label htmlFor="pos-tolov-savat-summasi-uzs" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                      To‘lov / Savat summasi (UZS)
                    </label>
                    {cartTotalUZS > 0 && (
                      <button
                        type="button"
                        onClick={() => setUsdCalculatorSaleTotalUzs(String(cartTotalUZS))}
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          color: 'var(--primary)',
                          background: 'rgba(var(--primary-rgb), 0.1)',
                          border: 'none',
                          borderRadius: 4,
                          padding: '2px 6px',
                          cursor: 'pointer',
                        }}
                      >
                        Savatdan olish ({money(cartTotalUZS)})
                      </button>
                    )}
                  </div>
                  <PriceInput
                    id="pos-tolov-savat-summasi-uzs"
                    value={usdCalculatorSaleTotalUzs}
                    onChange={(event) => setUsdCalculatorSaleTotalUzs(event.target.value)}
                    placeholder="0"
                    style={{ width: '100%', fontSize: 13, fontWeight: 700 }}
                  />
                </div>

                {/* 2. Mijoz Bergan Valyuta ($ USD) */}
                <div style={{ background: 'var(--bg-input)', padding: 10, borderRadius: 'var(--radius-xs)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label htmlFor="pos-mijoz-bergan-summa-usd" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                      Mijoz bergan summa ($ USD)
                    </label>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {['10', '20', '50', '100'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setUsdCalculatorAmount(preset)}
                          style={{
                            fontSize: 10.5,
                            fontWeight: 600,
                            padding: '1px 5px',
                            borderRadius: 4,
                            border: '1px solid var(--border-subtle)',
                            background: 'var(--bg-card)',
                            color: 'var(--text-secondary)',
                            cursor: 'pointer',
                          }}
                        >
                          ${preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <PriceInput
                    id="pos-mijoz-bergan-summa-usd"
                    value={usdCalculatorAmount}
                    onChange={(event) => setUsdCalculatorAmount(event.target.value)}
                    placeholder="0"
                    style={{ width: '100%', fontSize: 13, fontWeight: 700 }}
                  />
                </div>
              </div>

              {/* Calculation Result Banner */}
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 14px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-card)',
                }}
              >
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block' }}>USD ning so‘mdagi qiymati:</span>
                  <strong style={{ fontSize: 15, color: 'var(--primary)', fontWeight: 800 }}>
                    {usdAmount > 0 ? `${formatNumber(usdValueUzs)} UZS` : '0 UZS'}
                  </strong>
                </div>

                {effectiveSaleTotal > 0 && usdAmount > 0 && (
                  <div>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block' }}>
                      {changeUzs >= 0 ? 'Mijozga qaytim (so‘mda):' : 'Yetishmayotgan summa:'}
                    </span>
                    <strong
                      style={{
                        fontSize: 15,
                        fontWeight: 800,
                        color: changeUzs >= 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                      }}
                    >
                      {formatNumber(Math.abs(changeUzs))} UZS
                    </strong>
                  </div>
                )}
              </div>

              {/* Disclaimer Note */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                <Info size={13} style={{ flexShrink: 0 }} />
                <span>Faqat ma’lumot kalkulyatori: bu yerdagi dollar to‘lovga yozilmaydi. Chekni dollarda yozish uchun «USD savdo»ni yoqing.</span>
              </div>
            </section>
          );
        })()}

        {/* Category Pills Bar: the edge that hides more categories fades (scroll-hint). */}
        <div
          ref={categoryStripRef}
          className="scroll-hint"
          role="group"
          aria-label="Kategoriyalar"
          style={{
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            paddingBottom: 4,
          }}
        >
          <button
            onClick={() => handleCategorySelect(null)}
            style={{
              padding: '6px 14px',
              borderRadius: 'var(--radius-full)',
              border: selectedCategory === null ? '1px solid var(--primary)' : '1px solid var(--border-subtle)',
              background: selectedCategory === null ? 'var(--primary)' : 'var(--bg-chip)',
              color: selectedCategory === null ? 'var(--primary-foreground)' : 'var(--text-secondary)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Barchasi
          </button>
          {categories.map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => handleCategorySelect(cat.id)}
                style={{
                  padding: '6px 14px',
                  borderRadius: 'var(--radius-full)',
                  border: active ? '1px solid var(--primary)' : '1px solid var(--border-subtle)',
                  background: active ? 'var(--primary)' : 'var(--bg-chip)',
                  color: active ? 'var(--primary-foreground)' : 'var(--text-secondary)',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {cat.name}
              </button>
            );
          })}
        </div>

        {/* Product Cards Grid. Each card is a button, so Tab walks the list and scrolls it. */}
        <div
          role="region"
          aria-label="Tovarlar"
          className="pos-product-grid"
        >
          {loadingProducts ? (
            <div style={{ gridColumn: '1 / -1', padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
              <IlbiLoader label="Tovarlar yuklanmoqda..." />
            </div>
          ) : variants.length > 0 ? (
            paginatedVariants.map((row) => {
              const v = usdMode ? usdVariant(row, usdSaleRate) : row;
              const activePrice = getDefaultPrice(v);
              const inStock = Number(v.stock_quantity || 0) > 0;
              const available = inStock;
              // A warning only: a product at its limit sells like any other until none is left.
              const low = inStock && isLowStock(v);
              const title = v.product_name || v.name;
              const variantName = v.name && v.name !== v.product_name && v.name.toLowerCase() !== 'standart' ? v.name : '';
              return (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  aria-disabled={!available || undefined}
                  onClick={() => addToCart(v)}
                  onKeyDown={(event) => {
                    // A card that cannot be sold still answers, so the cashier hears why (same toast as a click).
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    addToCart(v);
                  }}
                  className={`glass-card pos-product-card${available ? ' interactive' : ' is-unavailable'}${low ? ' is-low-stock' : ''}`}
                >
                  <div className="pos-tile-top">
                    <span className="pos-tile-art" style={{ '--tile-hue': tileHue(title) }} aria-hidden="true">
                      {tileInitials(title)}
                    </span>
                    <span className={`pos-tile-stock${inStock ? '' : ' is-out'}${low ? ' is-low' : ''}`}
                      title={low ? `Kam qoldi. Eng kam qoldiq: ${v.min_quantity} ${v.unit || 'ta'}` : undefined}>
                      {inStock ? `${formatQuantity(v.stock_quantity, v.unit)} ${v.unit || 'ta'}` : 'Tugagan'}
                    </span>
                  </div>
                  <div className="pos-tile-name">{title}</div>
                  {variantName && (
                    <div className="pos-tile-meta">
                      <span>{variantName}</span>
                    </div>
                  )}

                  <div className="pos-tile-foot">
                    <div className="pos-tile-price">
                      {/* Only the price this sale uses. */}
                      <span className={isPartnerSale ? 'is-partner' : ''}>{priceLabelOf(v)}</span>
                      <strong className={isPartnerSale ? 'is-partner' : ''}>{formatPrice(activePrice, v.currency)}</strong>
                    </div>
                    <span className="pos-tile-add" aria-hidden="true">
                      <Plus size={17} strokeWidth={2.4} />
                    </span>
                  </div>
                </div>
              );
            })
          ) : (
            <div style={{ gridColumn: '1 / -1', padding: '60px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                Mahsulot topilmadi
              </div>
              <div style={{ fontSize: 13 }}>
                Ushbu filial omborida mahsulot mavjud emas yoki qoldig‘i 0 ga teng.
              </div>
            </div>
          )}
        </div>

        {/* POS Pagination Bar */}
        {variantCount > POS_PAGE_SIZE && (
          <Pagination
            currentPage={posPage}
            totalItems={variantCount}
            pageSize={POS_PAGE_SIZE}
            onPageChange={setPosPage}
            compact={true}
          />
        )}

        {/* Sticky Mobile Quick Cart Bar */}
        {isMobile && cart.length > 0 && (
          <div
            onClick={() => setMobileTab('cart')}
            style={{
              position: 'sticky',
              bottom: 8,
              zIndex: 30,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 16px',
              borderRadius: 14,
              background: 'linear-gradient(135deg, var(--primary) 0%, var(--primary-hover) 100%)',
              color: 'var(--text-on-primary)',
              fontWeight: 700,
              fontSize: 13.5,
              boxShadow: '0 8px 24px rgba(var(--primary-rgb), 0.42)',
              cursor: 'pointer',
              marginTop: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  background: 'rgba(0,0,0,0.12)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ShoppingBag size={18} />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800 }}>{totalCartQty} ta tovar savatda</div>
                <div style={{ fontSize: 12, opacity: 0.9 }}>{money(cartTotalUZS)}</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 800, fontSize: 13 }}>
              <span>Savatga o‘tish</span>
              <ChevronRight size={17} />
            </div>
          </div>
        )}
      </div>
      )}

      {/* Right Column: Live Cart Drawer */}
      {(!isMobile || mobileTab === 'cart') && (
        <div
          className="glass-card"
          style={{
            width: isMobile ? '100%' : 380,
            display: 'flex',
            flexDirection: 'column',
            padding: isMobile ? 14 : 20,
            background: 'var(--bg-surface)',
            boxSizing: 'border-box',
          }}
        >
          {/* Top navigation back button on mobile */}
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileTab('catalog')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'none',
                border: 'none',
                color: 'var(--primary)',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                padding: '4px 0 12px 0',
                marginBottom: 6,
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <ArrowLeft size={16} />
              <span>← Tovarlar qo‘shish (Katalogga qaytish)</span>
            </button>
          )}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingBottom: 14,
            borderBottom: '1px solid var(--border-subtle)',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShoppingBag size={20} color="var(--primary)" />
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Savat</h3>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                background: 'var(--primary)',
                color: 'var(--text-on-primary)',
                padding: '2px 8px',
                borderRadius: 'var(--radius-full)',
              }}
            >
              {cart.reduce((a, b) => a + (Number(b.quantity) || 0), 0)}
            </span>
          </div>
          {cart.length > 0 && (
            <button
              onClick={handleClearCart}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent-rose)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              Tozalash
            </button>
          )}
        </div>

        {usdMode && (
          <div
            role="status"
            data-testid="pos-usd-banner"
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', marginBottom: 10,
              borderRadius: 'var(--radius-sm)', border: '1px solid var(--accent-emerald)',
              background: 'rgba(var(--success-rgb), 0.1)', color: 'var(--accent-emerald)', fontSize: 12, fontWeight: 600,
            }}
          >
            <DollarSign size={15} style={{ flexShrink: 0 }} />
            <span style={{ flex: 1 }}>
              USD savdo: 1 USD = {formatNumber(usdSaleRate)} UZS. Chek, to‘lov va nasiya dollarda yoziladi; savdo tugagach kassa so‘mga qaytadi.
            </span>
            <button type="button" className="btn btn-secondary" onClick={toggleUsdSale} style={{ fontSize: 11, padding: '3px 8px' }}>
              O‘chirish
            </button>
          </div>
        )}

        {/* Cart Items List */}
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {cart.length > 0 ? (
            cart.map((item) => {
              const currentPrice = item.customPrice !== undefined ? item.customPrice : getDefaultPrice(item.variant);
              const numPrice = Number(currentPrice || 0);
              const qty = Number(item.quantity) || 0;
              // A note only: the cashier may sell at any price they type.
              const atTransferPrice = !isPartnerSale && isTransferPrice && transferPriceOf(item.variant) !== null;
              const wentUnder = lowPrice(
                numPrice,
                { name: atTransferPrice ? 'O‘tkazma narxi' : priceLabelOf(item.variant), price: getDefaultPrice(item.variant) },
                { name: 'Ulgurji 1', price: item.variant.price_partner },
              );
              const priceWarning = wentUnder
                ? `Diqqat, narx past: ${wentUnder.name} ${formatPrice(wentUnder.price, item.variant.currency)}`
                : null;
              const isBelowMin = !!priceWarning;
              // A dollar line next to so'm lines goes on its own dollar receipt; in a dollar
              // receipt (USD sale, or dollar goods alone) every line is the receipt's.
              const isUSD = !dollarReceipt && item.variant.currency === 'USD';
              const linePlan = isUSD ? usdPlan : discountPlan;
              const lineMoney = linePlan.lines.get(item.variant.id);
              const lineCurrency = isUSD ? 'USD' : mainCurrency;
              const availableStock = Number(item.variant.stock_quantity ?? 0);
              const isOutOfStock = availableStock <= 0;
              const isOverStock = Number(item.quantity) > availableStock;

              return (
                <div
                  key={item.variant.id}
                  style={{
                    padding: 12,
                    borderRadius: 'var(--radius-sm)',
                    background: (isOutOfStock || isOverStock) ? 'rgba(var(--danger-rgb), 0.06)' : 'rgba(255, 255, 255, 0.03)',
                    border: (isOutOfStock || isOverStock)
                      ? '1px solid var(--accent-rose)'
                      : isBelowMin
                      ? '1px solid var(--accent-amber)'
                      : '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.variant.product_name || item.variant.name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                        <span style={isPartnerSale ? { color: 'var(--accent-emerald)', fontWeight: 600 } : undefined}>
                          {priceLabelOf(item.variant)}: {formatPrice(getDefaultPrice(item.variant), item.variant.currency)}
                        </span>
                        {isOutOfStock ? (
                          <span style={{ color: 'var(--accent-rose)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <AlertTriangle size={11} />
                            <span>Omborda tugagan (0 ta)</span>
                          </span>
                        ) : isOverStock ? (
                          <span style={{ color: 'var(--accent-rose)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <AlertTriangle size={11} />
                            <span>Omborda faqat {availableStock} ta</span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.variant.id, -1)}
                        title="1 taga kamaytirish"
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 4,
                          border: 'none',
                          background: 'rgba(255, 255, 255, 0.08)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Minus size={12} />
                      </button>
                      <input data-api-field="quantity"
                        type="number"
                        min="1"
                        step={countsPieces(item.variant.unit) ? '1' : 'any'}
                        value={item.quantity ?? ''}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '') {
                            updateItemQuantity(item.variant.id, '');
                          } else {
                            const num = parseFloat(val);
                            if (!isNaN(num) && num >= 0) {
                              updateItemQuantity(item.variant.id, num);
                            }
                          }
                        }}
                        onBlur={() => {
                          const settled = settleCartQuantity(item.quantity, item.variant.unit, item.variant.stock_quantity);
                          updateItemQuantity(item.variant.id, settled.quantity, true);
                          if (settled.capped) {
                            toast.warning(`"${item.variant.product_name || item.variant.name}" omborda faqat ${settled.quantity} ta mavjud!`);
                          }
                        }}
                        title="Soni (qo‘lda kiritish mumkin)"
                        style={{
                          width: 46,
                          height: 24,
                          padding: '2px 4px',
                          textAlign: 'center',
                          borderRadius: 4,
                          border: '1px solid var(--border-card)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-primary)',
                          fontSize: 13,
                          fontWeight: 700,
                          outline: 'none',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.variant.id, 1)}
                        title="1 taga oshirish"
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 4,
                          border: 'none',
                          background: 'rgba(255, 255, 255, 0.08)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Plus size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFromCart(item.variant.id)}
                        title="Savatdan o‘chirish"
                        style={{
                          marginLeft: 4,
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: 4,
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {/* Editable Price Row */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 6, borderTop: '1px dashed var(--border-subtle)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>Narx ({isUSD || dollarReceipt ? '$' : 'UZS'}{receiptSettings?.is_vat_payer && !receiptSettings.price_includes_vat ? ', QQSsiz' : ''}):</span>
                      <PriceInput data-api-field="customPrice"
                        value={item.customPrice ?? ''}
                        onChange={(e) => updateItemPrice(item.variant.id, e.target.value)}
                        style={{
                          width: 105,
                          padding: '4px 8px',
                          borderRadius: 'var(--radius-xs)',
                          border: isBelowMin ? '1px solid var(--accent-amber)' : '1px solid var(--border-card)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-primary)',
                          fontSize: 13,
                          fontWeight: 700,
                          outline: 'none',
                        }}
                      />
                      {canDiscount && !item.discount && (
                        <AddDiscountButton
                          label={cartLineLabel(item.variant)}
                          text={null}
                          onClick={() => setItemDiscount(item.variant.id, { kind: 'percent', value: '' })}
                        />
                      )}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', textAlign: 'right' }}>
                      {lineMoney && (lineMoney.saved.line > 0 || lineMoney.promoOff > 0) ? (
                        <>
                          <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-muted)', textDecoration: 'line-through' }}>
                            {formatPrice(lineMoney.full, lineCurrency)}
                          </div>
                          <div data-testid={`line-total-${item.variant.id}`}>{formatPrice(lineMoney.gross - lineMoney.saved.line, lineCurrency)}</div>
                        </>
                      ) : (
                        <span data-testid={`line-total-${item.variant.id}`}>
                          {formatPrice(lineMoney ? lineMoney.gross : calculateTaxLine(qty, numPrice, receiptSettings || {}).totalAmount, lineCurrency)}
                        </span>
                      )}
                    </div>
                  </div>

                  {!isUSD && promoLines.get(item.variant.id) && (
                    <div data-testid={`line-promotion-${item.variant.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
                      {lineLabels(promoLines.get(item.variant.id)).map((label) => (
                        <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: 'var(--accent-emerald)' }}>
                          <Gift size={12} style={{ flexShrink: 0 }} />
                          {label}
                        </span>
                      ))}
                    </div>
                  )}

                  {item.discount && (
                    <DiscountEditor
                      id={`line-${item.variant.id}`}
                      label={cartLineLabel(item.variant)}
                      discount={item.discount}
                      onChange={(next) => setItemDiscount(item.variant.id, next)}
                      onRemove={() => setItemDiscount(item.variant.id, null)}
                      saved={lineMoney?.saved.line || 0}
                      currency={lineCurrency}
                      problem={linePlan.problem?.key === item.variant.id ? linePlan.problem.message : null}
                      autoFocus={item.discount.value === ''}
                    />
                  )}

                  {/* Advisory warning if entered price is lower than floor price */}
                  {receiptSettings?.is_vat_payer && <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>QQS {Number(receiptSettings.vat_rate)}% {receiptSettings.price_includes_vat ? 'narx ichida' : 'jami summaga qo‘shilgan'}</div>}
              {priceWarning && (
                    <div role="note" style={{ fontSize: 10, color: 'var(--accent-amber)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                      {priceWarning}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', gap: 8 }}>
              <ShoppingBag size={36} strokeWidth={1.5} />
              <div style={{ fontSize: 13 }}>Savat hozircha bo‘sh</div>
              <div style={{ fontSize: 11 }}>Tovar ustiga bosing yoki skan qiling</div>
            </div>
          )}
        </div>

        {/* Cart Totals & Checkout Button */}
        <div ref={cartFooterRef} style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 16, marginTop: 12 }}>
          {cartTotalUSD > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Valyuta (USD):</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--accent-emerald)' }}>
                {formatUSD(cartTotalUSD)}
              </span>
            </div>
          )}
          {cartUZS.length > 0 && promoHints.length > 0 && (
            <div data-testid="promotion-hints" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
              {promoHints.map((hint) => (
                <div
                  key={hint.key}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 'var(--radius-sm)',
                    background: 'rgba(var(--success-rgb), 0.08)', border: '1px dashed var(--accent-emerald)', fontSize: 12,
                  }}
                >
                  <Gift size={14} style={{ flexShrink: 0, color: 'var(--accent-emerald)' }} />
                  <span style={{ flex: 1, color: 'var(--text-secondary)', lineHeight: 1.35 }}>{hint.text}</span>
                  {hint.add && (
                    <button
                      type="button"
                      onClick={() => addHintedUnits(hint)}
                      aria-label={`Aksiya: ${hint.quantity} dona qo‘shish`}
                      style={{
                        padding: '4px 10px', borderRadius: 'var(--radius-xs)', border: '1px solid var(--accent-emerald)',
                        background: 'transparent', color: 'var(--accent-emerald)', fontSize: 12, fontWeight: 700, cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Qo‘shish
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {isSplitCheckout && receiptDiscount && (
            <div data-testid="pos-receipt-discount-split" style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
              Chek chegirmasi bitta valyutadagi chekka beriladi: dollar va so‘mdagi tovarlar alohida chek bo‘ladi.
            </div>
          )}
          {cartUZS.length > 0 && !isSplitCheckout && (receiptDiscount || canDiscount) && (
            <div style={{ marginBottom: 10 }}>
              {receiptDiscount ? (
                <DiscountEditor
                  id="receipt"
                  label="Chek"
                  title="Chek chegirmasi"
                  discount={receiptDiscount}
                  onChange={setReceiptDiscount}
                  onRemove={resetReceiptDiscount}
                  saved={discountPlan.saved.receipt}
                  currency={mainCurrency}
                  problem={discountPlan.problem?.key === 'receipt' ? discountPlan.problem.message : null}
                  autoFocus={receiptDiscount.value === ''}
                />
              ) : (
                <AddDiscountButton label="Chek" text="Chek chegirmasi" onClick={() => setReceiptDiscount({ kind: 'percent', value: '' })} />
              )}
              {discountLimit !== null && (
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                  Sizga ruxsat: har bir tovarga ko‘pi bilan {formatPercent(discountLimit)}% chegirma.
                </div>
              )}
            </div>
          )}
          {(discountPlan.saved.amount > 0 || promotionAmount > 0) && (
            <div data-testid="cart-discount-summary" style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 6, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>{deductionsLabel}:</span>
                <span style={{ color: 'var(--text-secondary)' }}>{money(beforeDeductions)}</span>
              </div>
              {promotionAmount > 0 && (
                <div data-testid="cart-promotion-total" style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: 'var(--accent-emerald)' }}>
                  <span>Aksiyalar:</span>
                  <span>−{money(promotionAmount)}</span>
                </div>
              )}
              {discountPlan.saved.amount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: 'var(--accent-emerald)' }}>
                  <span>Chegirma:</span>
                  <span>−{money(discountPlan.saved.amount)}</span>
                </div>
              )}
            </div>
          )}
          {promotion.failed && (
            <div role="status" style={{ fontSize: 11, color: 'var(--accent-amber)', marginBottom: 6 }}>
              Aksiyalarni tekshirib bo‘lmadi: chek aksiyasiz hisoblanadi, server sotuvda yana tekshiradi.
            </div>
          )}
          {discountPlan.problem && discountPlan.problem.key !== 'receipt' && (
            <div role="alert" style={{ fontSize: 12, color: 'var(--accent-rose)', fontWeight: 600, marginBottom: 8 }}>
              Chegirmani tuzating: savatdagi qizil xabarni ko‘ring.
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 16 }}>
            <span style={{ fontSize: 14, color: 'var(--text-secondary)' }}>Jami Summa:</span>
            <span data-testid="cart-total" style={{ fontSize: 22, fontWeight: 800, fontFamily: 'var(--font-display)', color: 'var(--text-primary)' }}>
              {money(cartTotalUZS)}
            </span>
          </div>

          {hasStockError && (
            <div
              style={{
                background: 'rgba(var(--danger-rgb), 0.12)',
                border: '1px solid var(--accent-rose)',
                color: 'var(--accent-rose)',
                padding: '8px 12px',
                borderRadius: 'var(--radius-sm)',
                fontSize: 12,
                fontWeight: 600,
                marginBottom: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <span>Savatda omborda qolmagan yoki yetarli bo‘lmagan tovarlar bor!</span>
            </div>
          )}

          <button
            onClick={handleOpenCheckout}
            disabled={cart.length === 0 || hasStockError || Boolean(discountPlan.problem)}
            style={{
              width: '100%',
              padding: '14px',
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              background: cart.length > 0 && !hasStockError && !discountPlan.problem
                ? 'var(--primary)'
                : 'var(--bg-chip)',
              color: cart.length > 0 && !hasStockError && !discountPlan.problem ? 'var(--text-on-primary)' : 'var(--text-muted)',
              fontSize: 16,
              fontWeight: 700,
              cursor: cart.length > 0 && !hasStockError && !discountPlan.problem ? 'pointer' : 'not-allowed',
              boxShadow: cart.length > 0 && !hasStockError && !discountPlan.problem ? 'var(--primary-glow)' : 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              transition: 'all var(--transition-fast)',
            }}
          >
            <CreditCard size={18} />
            <span>To‘lovga O‘tish</span>
          </button>
        </div>
      </div>
      )}

      {/* Checkout Modal */}
      <Modal
        isOpen={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        title={usdMode ? `To‘lovni qabul qilish (USD, 1 USD = ${formatNumber(usdSaleRate)} UZS)` : onlyDollarGoods ? 'To‘lovni qabul qilish (USD)' : 'To‘lovni qabul qilish'}
        maxWidth={isSplitCheckout ? 840 : 540}
      >
        <form onSubmit={handleConfirmSale} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {expiredCartItems.length > 0 && <div role="alert" style={{ padding: 14, border: '1px solid var(--accent-amber)', borderRadius: 8, background: 'rgba(var(--primary-rgb), .1)' }}>
            <strong>Diqqat: yaroqlilik muddati o‘tgan partiya bor.</strong>
            {expiredCartItems.map(({ variant, batches }) => <div key={variant.id}>{variant.product_name || variant.name}: {batches.map(batch => `${batch.batch_code || 'Partiya'} — ${batch.expires_on}`).join('; ')}</div>)}
            <div>Sotuvni davom ettirish mumkin.</div>
          </div>}
          {/* Payment Method Selector */}
          <div>
            <label id="pos-tolov-usuli-label" style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>
              To‘lov Usuli
            </label>
            <div role="group" aria-labelledby="pos-tolov-usuli-label" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
              {[
                { id: 'CASH', label: 'Naqd Pul', icon: Banknote },
                { id: 'CARD', label: 'Bank Karta', icon: CreditCard },
                { id: 'DEBT', label: 'Nasiya / Qarz', icon: Receipt },
                { id: 'MIXED', label: 'Aralash', icon: Split },
              ].map((m) => {
                const active = paymentMethod === m.id;
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`payment-${m.id.toLowerCase()}`}
                    onClick={() => setPaymentMethod(m.id)}
                    style={{
                      padding: '12px 10px',
                      borderRadius: 'var(--radius-sm)',
                      border: active ? '1px solid var(--accent-emerald)' : '1px solid var(--border-subtle)',
                      background: active ? 'rgba(var(--success-rgb), 0.15)' : 'rgba(255, 255, 255, 0.03)',
                      color: active ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <Icon size={20} color={active ? 'var(--accent-emerald)' : 'var(--text-muted)'} />
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Counterparty selection: Required for DEBT, recommended for Partner sale, optional for regular sale */}
          {checkoutOpen && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label
                  id="pos-counterparty-label"
                  style={{
                    fontSize: 13,
                    fontWeight: needsCustomer ? 700 : 500,
                    color: needsCustomer && !customerChosen ? 'var(--accent-amber)' : 'var(--text-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span>
                    {needsCustomer
                      ? 'Kontragent (Nasiya qarzdor mijoz) *'
                      : isPartnerSale
                      ? 'Ulgurji xaridor / kontragent'
                      : 'Mijoz / Hamkor biriktirish (Ixtiyoriy)'}
                  </span>
                  {needsCustomer && !customerChosen && (
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: 4,
                        background: 'rgba(245, 158, 11, 0.15)',
                        color: 'var(--accent-amber)',
                      }}
                    >
                      Majburiy
                    </span>
                  )}
                </label>
              </div>

              {counterpartyList.error && (
                <div role="alert" style={{ fontSize: 11.5, color: 'var(--accent-rose)', marginBottom: 6 }}>
                  {counterpartyList.error.message}
                </div>
              )}

              {selectedCounterparty && selectedCounterpartyRow ? (
                /* Sleek Selected Customer Card */
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-sm, 10px)',
                    background: 'var(--bg-input, rgba(255, 255, 255, 0.04))',
                    border: isPartnerSale
                      ? '1px solid var(--accent-emerald)'
                      : needsCustomer
                      ? '1px solid var(--primary)'
                      : '1px solid var(--border-card)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: '50%',
                        background: isPartnerSale
                          ? 'rgba(16, 185, 129, 0.15)'
                          : 'rgba(var(--primary-rgb), 0.15)',
                        color: isPartnerSale ? 'var(--accent-emerald)' : 'var(--primary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <User size={18} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                          {selectedCounterpartyRow.name}
                        </span>
                        {selectedCounterpartyRow.target_tenant_name && (
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: 'rgba(16, 185, 129, 0.15)',
                              color: 'var(--accent-emerald)',
                            }}
                          >
                            B2B: {selectedCounterpartyRow.target_tenant_name}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                        <span>{customerPhones(selectedCounterpartyRow) || 'Telefon kiritilmagan'}</span>
                        {(Number(selectedCounterpartyRow.debt_balance_uzs || 0) > 0 || Number(selectedCounterpartyRow.debt_balance_usd || 0) > 0) && (
                          <span style={{ color: 'var(--accent-rose)', fontWeight: 600 }}>
                            • Qarz: {selectedCounterpartyRow.debt_balance_uzs ? `${formatNumber(Number(selectedCounterpartyRow.debt_balance_uzs))} UZS` : ''} {selectedCounterpartyRow.debt_balance_usd ? `${selectedCounterpartyRow.debt_balance_usd} USD` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCounterparty('');
                      setSelectedCounterpartyRow(null);
                      setDebtDueDate('');
                      setCounterpartySearch('');
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '6px 11px',
                      borderRadius: 6,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-chip, rgba(255, 255, 255, 0.06))',
                      color: 'var(--accent-rose)',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                    title="Mijozni almashtirish yoki bekor qilish"
                  >
                    <X size={13} />
                    <span>O‘zgartirish</span>
                  </button>
                </div>
              ) : newCustomer ? (
                <SaveCustomerPanel
                  draft={newCustomer}
                  onChange={setNewCustomer}
                  onCancel={resetNewCustomer}
                  onChooseKnown={chooseCustomer}
                  onCredit={needsCustomer}
                  canSearch={can('sales.manage_counterparty') || can('sales.record_debt_payment')}
                  tenantId={activeTenant?.id}
                />
              ) : (
                /* Single, Unified Searchable Select */
                <><CustomSelect
                  aria-labelledby="pos-counterparty-label"
                  value={selectedCounterparty}
                  onChange={(val) => chooseCustomer(counterparties.find((row) => String(row.id) === String(val)) || null)}
                  searchable
                  searchValue={counterpartySearch}
                  onSearchChange={setCounterpartySearch}
                  searchPlaceholder="Mijoz nomi yoki telefon raqami..."
                  searchLoading={counterpartyList.loading}
                  icon={User}
                  placeholder={
                    needsCustomer
                      ? 'Mijozni tanlang (Majburiy)...'
                      : isPartnerSale
                      ? 'Hamkor do‘kon / sherikni tanlang...'
                      : 'Oddiy chakana xaridor (Biriktirilmagan)'
                  }
                  options={[
                    ...(!needsCustomer
                      ? [
                          {
                            value: '',
                            label: 'Oddiy chakana xaridor (Biriktirilmagan)',
                            icon: UserX,
                          },
                        ]
                      : []),
                    ...counterparties.map((cp) => ({
                      value: cp.id,
                      label: `${cp.name} (${cp.phone_number || 'Tel yo‘q'})`,
                      badge: cp.target_tenant_name ? `B2B: ${cp.target_tenant_name}` : null,
                      icon: UserCheck,
                    })),
                  ]}
                  footer={
                    counterpartyList.total > 20 ? (
                      <div style={{ padding: '4px 6px', borderTop: '1px solid var(--border-subtle)' }}>
                        <Pagination
                          compact
                          currentPage={counterpartyList.page}
                          totalItems={counterpartyList.total}
                          onPageChange={counterpartyList.setPage}
                        />
                      </div>
                    ) : null
                  }
                  fullWidth
                  style={{
                    ...(needsCustomer && !selectedCounterparty
                      ? { border: '1px solid var(--accent-amber)', background: 'rgba(245, 158, 11, 0.04)' }
                      : isPartnerSale
                      ? { border: '1px solid var(--accent-emerald)' }
                      : {}),
                  }}
                />
                <SaveCustomerQuestion onSave={setNewCustomer} /></>
              )}
            </div>
          )}

          {isMixed && (
            <MixedPaymentFields
              parts={mixedParts}
              onChange={setMixedParts}
              total={cartTotalUZS}
              plan={mixedPlan}
              maxBonus={maxBonus}
              currency={mainCurrency}
            />
          )}
          {bonusAllowed && !newCustomer && (
            <BonusPaymentPanel
              card={bonusCard.card}
              rulesRunning={bonusRulesRunning}
              customerChosen={Boolean(selectedCounterparty)}
              total={cartTotalUZS}
              spent={isMixed ? mixedPlan.bonus : 0}
              onUse={(value) => {
                setPaymentMethod('MIXED');
                setMixedParts((parts) => ({ ...EMPTY_PARTS, ...parts, bonus: value }));
              }}
            />
          )}
          {needsCustomer && customerChosen && (
            <DebtDueDateField value={debtDueDate} onChange={setDebtDueDate} />
          )}
          {needsCustomer && selectedCounterparty && (
            <DebtLimitNote customer={selectedCounterpartyRow} saleTotal={creditAmount} />
          )}

          {/* DUAL-CURRENCY SPLIT VIEW (USD on Left, UZS on Right with vertical divider line) */}
          {isSplitCheckout ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 24,
                borderTop: '1px solid var(--border-subtle)',
                paddingTop: 16,
              }}
            >
              {/* LEFT COLUMN: USD */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  paddingRight: 16,
                  borderRight: '1px solid var(--border-card)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'rgba(var(--success-rgb), 0.12)',
                    border: '1px solid rgba(var(--success-rgb), 0.25)',
                  }}
                >
                  <span
                    style={{
                      fontWeight: 700,
                      fontSize: 13,
                      color: 'var(--accent-emerald)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <DollarSign size={15} />
                    <span>USD Tovarlar ({cartUSD.length})</span>
                  </span>
                  <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--accent-emerald)' }}>
                    {formatUSD(cartTotalUSD)}
                  </span>
                </div>

                {/* Items list */}
                <div
                  style={{
                    maxHeight: 180,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    paddingRight: 4,
                  }}
                >
                  {cartUSD.map((item) => {
                    const price = getItemEffectivePrice(item);
                    const usdLine = usdPlan.lines.get(item.variant.id);
                    const lineTotal = usdLine
                      ? usdLine.gross - usdLine.saved.line
                      : calculateTaxLine(item.quantity, price, receiptSettings || {}).totalAmount;
                    return (
                      <div
                        key={item.variant.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 12,
                          background: 'rgba(255, 255, 255, 0.03)',
                          padding: '7px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                            {item.variant.product_name}
                          </span>
                          <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 4 }}>
                            ({formatQuantity(item.quantity, item.variant.unit)})
                          </span>
                        </div>
                        <span style={{ fontWeight: 700, color: 'var(--accent-emerald)' }}>
                          {formatUSD(lineTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Cash & Change for USD */}
                {paymentMethod === 'CASH' && (
                  <div
                    style={{
                      background: 'rgba(255, 255, 255, 0.02)',
                      padding: 12,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <label htmlFor="pos-mijozdan-qabul-qilingan-summa" style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      Mijozdan qabul qilingan summa ($)
                    </label>
                    <PriceInput
                      id="pos-mijozdan-qabul-qilingan-summa"
                      value={paidAmountUSD}
                      onChange={(e) => setPaidAmountUSD(e.target.value)}
                      placeholder="0"
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-card)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-primary)',
                        fontSize: 16,
                        fontWeight: 700,
                        outline: 'none',
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginTop: 8,
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: 'rgba(255, 255, 255, 0.04)',
                      }}
                    >
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Qaytim (USD):</span>
                      <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--accent-emerald)' }}>
                        {formatUSD(changeDueUSD)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT COLUMN: UZS */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  paddingLeft: 6,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'rgba(59, 130, 246, 0.12)',
                    border: '1px solid rgba(59, 130, 246, 0.25)',
                  }}
                >
                  <span
                    style={{
                      fontWeight: 700,
                      fontSize: 13,
                      color: 'var(--primary)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <Banknote size={15} />
                    <span>UZS Tovarlar ({cartUZS.length})</span>
                  </span>
                  <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--primary)' }}>
                    {money(cartTotalUZS)}
                  </span>
                </div>

                {/* Items list */}
                <div
                  style={{
                    maxHeight: 180,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    paddingRight: 4,
                  }}
                >
                  {cartUZS.map((item) => {
                    const price = getItemEffectivePrice(item);
                    const lineTotal = discountPlan.lines.get(item.variant.id)?.total
                      ?? calculateTaxLine(item.quantity, price, receiptSettings || {}).totalAmount;
                    return (
                      <div
                        key={item.variant.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 12,
                          background: 'rgba(255, 255, 255, 0.03)',
                          padding: '7px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                            {item.variant.product_name}
                          </span>
                          <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 4 }}>
                            ({formatQuantity(item.quantity, item.variant.unit)})
                          </span>
                        </div>
                        <span style={{ fontWeight: 700, color: 'var(--primary)' }}>
                          {formatNumber(lineTotal)} UZS
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Cash & Change for UZS */}
                {paymentMethod === 'CASH' && (
                  <div
                    style={{
                      background: 'rgba(255, 255, 255, 0.02)',
                      padding: 12,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <label htmlFor="pos-mijozdan-qabul-qilingan-summa-2" style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      Mijozdan qabul qilingan summa ({mainCurrency})
                    </label>
                    <PriceInput
                      id="pos-mijozdan-qabul-qilingan-summa-2"
                      value={paidAmountUZS}
                      onChange={(e) => setPaidAmountUZS(e.target.value)}
                      placeholder="0"
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-card)',
                        background: 'var(--bg-input)',
                        color: 'var(--text-primary)',
                        fontSize: 16,
                        fontWeight: 700,
                        outline: 'none',
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginTop: 8,
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: 'rgba(255, 255, 255, 0.04)',
                      }}
                    >
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Qaytim (UZS):</span>
                      <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--primary)' }}>
                        {money(changeDueUZS)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* SINGLE CURRENCY VIEW (compact layout when only one currency is present) */
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
              {hasUSD ? (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Jami to‘lov summasi:</span>
                    <span style={{ fontSize: 20, fontWeight: 800, color: 'var(--accent-emerald)' }}>
                      {formatUSD(cartTotalUSD)}
                    </span>
                  </div>
                  {paymentMethod === 'CASH' && (
                    <div>
                      <label htmlFor="pos-mijozdan-qabul-qilingan-summa-3" style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Mijozdan qabul qilingan summa ($)
                      </label>
                      <PriceInput
                        id="pos-mijozdan-qabul-qilingan-summa-3"
                        value={paidAmountUSD}
                        onChange={(e) => setPaidAmountUSD(e.target.value)}
                        placeholder="0"
                        style={{
                          width: '100%',
                          padding: '12px 14px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--border-card)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-primary)',
                          fontSize: 16,
                          fontWeight: 700,
                          outline: 'none',
                        }}
                      />
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          marginTop: 8,
                          padding: '10px 14px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'rgba(255, 255, 255, 0.04)',
                        }}
                      >
                        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Qaytim:</span>
                        <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent-emerald)' }}>
                          {formatUSD(changeDueUSD)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  {(discountPlan.saved.amount > 0 || promotionAmount > 0) && (
                    <div data-testid="checkout-discount" style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 8, fontSize: 13 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                        <span>{deductionsLabel}:</span>
                        <span>{money(beforeDeductions)}</span>
                      </div>
                      {promotionAmount > 0 && (
                        <div data-testid="checkout-promotion" style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--accent-emerald)' }}>
                          <span>Aksiyalar:</span>
                          <span>−{money(promotionAmount)}</span>
                        </div>
                      )}
                      {discountPlan.saved.lines > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--accent-emerald)' }}>
                          <span>Tovar chegirmalari:</span>
                          <span>−{money(discountPlan.saved.lines)}</span>
                        </div>
                      )}
                      {discountPlan.saved.receipt > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--accent-emerald)' }}>
                          <span>Chek chegirmasi:</span>
                          <span>−{money(discountPlan.saved.receipt)}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Jami to‘lov summasi:</span>
                    <span data-testid="checkout-total" style={{ fontSize: 20, fontWeight: 800, color: 'var(--primary)' }}>
                      {money(cartTotalUZS)}
                    </span>
                  </div>
                  {paymentMethod === 'CASH' && (
                    <div>
                      <label htmlFor="pos-mijozdan-qabul-qilingan-summa-4" style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Mijozdan qabul qilingan summa ({mainCurrency})
                      </label>
                      <PriceInput
                        id="pos-mijozdan-qabul-qilingan-summa-4"
                        value={paidAmountUZS}
                        onChange={(e) => setPaidAmountUZS(e.target.value)}
                        placeholder="0"
                        style={{
                          width: '100%',
                          padding: '12px 14px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--border-card)',
                          background: 'var(--bg-input)',
                          color: 'var(--text-primary)',
                          fontSize: 16,
                          fontWeight: 700,
                          outline: 'none',
                        }}
                      />
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          marginTop: 8,
                          padding: '10px 14px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'rgba(255, 255, 255, 0.04)',
                        }}
                      >
                        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Qaytim:</span>
                        <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent-emerald)' }}>
                          {money(changeDueUZS)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Common Footer Buttons */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 10, borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
            <button
              type="button"
              onClick={() => setCheckoutOpen(false)}
              style={{
                padding: '10px 18px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-subtle)',
                background: 'transparent',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={submittingSale}
              style={{
                padding: '11px 26px',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                background: 'var(--primary)',
                color: 'var(--primary-foreground)',
                fontWeight: 700,
                fontSize: 15,
                cursor: submittingSale ? 'not-allowed' : 'pointer',
                boxShadow: 'var(--primary-glow)',
              }}
            >
              {submittingSale ? 'Saqlanmoqda...' : 'Sotuvni Tasdiqlash'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Receipt Print Modal */}
      <Modal isOpen={receiptOpen} onClose={() => setReceiptOpen(false)} title="Chek kvitansiyasi" maxWidth={440}>
        <div style={{ textAlign: 'center', padding: '10px 0' }}>
          <div className="no-print">
            <CheckCircle size={36} color="var(--accent-emerald)" style={{ margin: '0 auto 8px' }} />
            <h3 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 2px', color: 'var(--text-primary)' }}>
              Sotuv muvaffaqiyatli yakunlandi!
            </h3>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, margin: '0 0 16px' }}>
              {completedSales.length > 1
                ? `${completedSales.length} ta chek shakllantirildi (Dual-valyuta)`
                : `Chek raqami: #${completedSales[0]?.receipt_number || completedSales[0]?.id}`}
            </p>
          </div>

          {/* Thermal Printer Format Switcher */}
          <div className="no-print" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6, marginBottom: 14 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', marginRight: 4 }}>
              Printer:
            </span>
            <button
              type="button"
              onClick={() => setReceiptPaperWidth('58mm')}
              style={{
                padding: '5px 12px',
                borderRadius: 'var(--radius-xs)',
                border: receiptPaperWidth === '58mm' ? '1px solid var(--primary)' : '1px solid var(--border-subtle)',
                background: receiptPaperWidth === '58mm' ? 'rgba(59, 130, 246, 0.15)' : 'transparent',
                color: receiptPaperWidth === '58mm' ? 'var(--primary)' : 'var(--text-secondary)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              58 mm (Uzum/Kichik termal)
            </button>
            <button
              type="button"
              onClick={() => setReceiptPaperWidth('80mm')}
              style={{
                padding: '5px 12px',
                borderRadius: 'var(--radius-xs)',
                border: receiptPaperWidth === '80mm' ? '1px solid var(--primary)' : '1px solid var(--border-subtle)',
                background: receiptPaperWidth === '80mm' ? 'rgba(59, 130, 246, 0.15)' : 'transparent',
                color: receiptPaperWidth === '80mm' ? 'var(--primary)' : 'var(--text-secondary)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              80 mm (Katta POS)
            </button>
          </div>

          {/* Authentic Real-world Thermal Receipt Slip */}
          <div style={{ marginBottom: 18, display: 'flex', justifyContent: 'center' }}>
            <ReceiptSlip
              id="printable-pos-receipt"
              sales={completedSales}
              paidAmountUZS={paidAmountUZS}
              paidAmountUSD={paidAmountUSD}
              changeDueUZS={changeDueUZS}
              changeDueUSD={changeDueUSD}
              paperWidth={receiptPaperWidth}
            />
          </div>

          <div className="no-print" style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
            <ShareDocumentButton
              elementId="printable-pos-receipt"
              title={`ILBI Chek ${completedSales?.[0]?.receipt_number || ''}`}
              sales={completedSales}
              paperWidth={receiptPaperWidth}
            />
            <button
              type="button"
              onClick={() => printReceiptSlip('printable-pos-receipt', 'ILBI Savdo Cheki', receiptPaperWidth)}
              style={{
                padding: '10px 18px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-card)',
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                fontWeight: 600,
                fontSize: 14,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Printer size={16} />
              <span>Chekni chop etish ({receiptPaperWidth})</span>
            </button>
            {/* A4 Invoice only for Debt or Partner/Counterparty/B2B sales */}
            {(completedSales || []).some(
              (s) =>
                saleHasDebt(s) ||
                Boolean(s.is_partner_sale) ||
                Boolean(s.counterparty) ||
                Boolean(s.counterparty_name) ||
                Boolean(s.b2b_target_tenant)
            ) && (
              <button
                type="button"
                onClick={() => handleOpenPosInvoice()}
                style={{
                  padding: '10px 18px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-card)',
                  background: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                  fontWeight: 600,
                  fontSize: 14,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <FileText size={16} style={{ color: 'var(--primary)' }} />
                <span>A4 Faktura</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setReceiptOpen(false)}
              style={{
                padding: '10px 22px',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                background: 'var(--primary)',
                color: 'var(--primary-foreground)',
                fontWeight: 700,
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              Yopish
            </button>
          </div>
        </div>
      </Modal>

      {/* Official A4 Invoice Modal */}
      <InvoiceA4Modal
        isOpen={posInvoiceModalOpen}
        onClose={() => setPosInvoiceModalOpen(false)}
        sale={selectedPosInvoiceSale}
      />

      {/* Camera Barcode Scanner Modal */}
      <CameraBarcodeScanner
        isOpen={cameraScannerOpen}
        onClose={() => setCameraScannerOpen(false)}
        onScan={handleCameraBarcodeScan}
        title="POS Shtrix-kod Skaneri"
      />
    </div>
  );
}
