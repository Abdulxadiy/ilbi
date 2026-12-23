import { taxLine } from '../../domain/tax';
import { quantityMilli, parseQuantity } from '../../domain/quantity';
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isDesignPreview } from '../../dev/preview';
import { useAuth } from '../auth/AuthContext';
import { usePermissions } from '../auth/usePermissions';
import { cartDraftKey, newDraft, readCartDraft, emptyPayment, type PaymentDraft } from './drafts';
import { failureDetails } from '../../api/errors';
import { parseDiscountRequest, type DiscountRequest } from './discounts';
import { mixedCurrencyProblem } from './currency';
import { priceFor, type PriceMode } from '../catalog/model';

export interface CartItem {
  variantId: number;
  productId: number;
  productName: string;
  variantName?: string;
  unit: string;
  defaultPrice: number;
  unitPrice: number; // Customer negotiated price for this sale
  quantity: number;
  barcode?: string;
  imageUrl?: string;
  currency?: 'UZS' | 'USD';
  /** Ulgurji 1. */
  partnerPrice?: number;
  /** Ulgurji 2 (platform v2.2.0): 0 when not set or not shown to this person. */
  wholesale2Price?: number;
  /** This line's own discount (F-03), as the cashier typed it. */
  discount?: DiscountRequest | null;
}

export interface SelectedCustomer {
  id: number;
  name: string;
  phoneNumber: string;
  phoneNumber2?: string;
  targetTenantId?: number | null;
  targetTenantName?: string;
  debtDueDate?: string | null;
  // Credit limit (F-30) and UZS debt when the customer was chosen; the server checks again.
  debtBalanceUzs?: string;
  /** Dollar debt, only when there is some: shown next to the so'm one, the limit does not count it. */
  debtBalanceUsd?: string;
  debtLimitUzs?: string | null;
}

interface CartContextType {
  /** The Ombor boxes: Ulgurji 1 (`partner`) and, inside it, Ulgurji 2. They stay on between sales. */
  partner: boolean; wholesale2: boolean; setPartner: (value: boolean) => void; setPriceMode: (mode: PriceMode) => void;
  cartId: string; payment: PaymentDraft; setPayment: (patch: Partial<PaymentDraft>) => void;
  ready: boolean;
  saving: boolean;
  persistenceError: string | null;
  retryPersistence: () => void;
  flushDraft: () => Promise<void>;
  items: CartItem[];
  customer: SelectedCustomer | null;
  totalQuantity: number;
  totalTypes: number;
  totalAmount: number;
  addItem: (item: Omit<CartItem, 'quantity' | 'unitPrice'> & { quantity?: number; unitPrice?: number }) => void;
  updateQuantity: (variantId: number, quantity: number) => void;
  updateItemPrice: (variantId: number, newUnitPrice: number) => void;
  removeItem: (variantId: number) => void;
  /** Empties the cart after a sale or a sync; nothing is reported. */
  clearCart: () => void;
  /** The cashier empties the cart without a sale: reported (F-16), then cleared. */
  discardCart: () => void;
  setCustomer: (customer: SelectedCustomer | null) => void;
  /** A line's own discount, or null to take it off (F-03). */
  setItemDiscount: (variantId: number, discount: DiscountRequest | null) => void;
  /** The discount on the whole receipt (F-03); it goes when the cart empties. */
  receiptDiscount: DiscountRequest | null;
  setReceiptDiscount: (discount: DiscountRequest | null) => void;
  loadCanonicalFixture: () => void;
}

const CartContext = createContext<CartContextType>({
  partner: false, wholesale2: false, setPartner: () => {}, setPriceMode: () => {},
  cartId: '', payment: emptyPayment(), setPayment: () => {},
  ready: false, saving: false, persistenceError: null, retryPersistence: () => {}, flushDraft: async () => {},
  items: [],
  customer: null,
  totalQuantity: 0,
  totalTypes: 0,
  totalAmount: 0,
  addItem: () => {},
  updateQuantity: () => {},
  updateItemPrice: () => {},
  removeItem: () => {},
  clearCart: () => {},
  discardCart: () => {},
  setCustomer: () => {},
  setItemDiscount: () => {},
  receiptDiscount: null,
  setReceiptDiscount: () => {},
  loadCanonicalFixture: () => {},
});

export const CANONICAL_CART_ITEMS: CartItem[] = [
  { variantId: 1, productId: 1, productName: 'Sut 1 L', unit: '1 L', defaultPrice: 12000, unitPrice: 12000, quantity: 2 },
  { variantId: 2, productId: 2, productName: 'Non', unit: '1 dona', defaultPrice: 4000, unitPrice: 4000, quantity: 3 },
  { variantId: 3, productId: 3, productName: 'Suv 1.5 L', unit: '1.5 L', defaultPrice: 5000, unitPrice: 5000, quantity: 2 },
  { variantId: 4, productId: 4, productName: 'Shakar 1 kg', unit: '1 kg', defaultPrice: 16000, unitPrice: 16000, quantity: 1 },
  { variantId: 5, productId: 5, productName: 'Choy 100 g', unit: '100 g', defaultPrice: 18000, unitPrice: 18000, quantity: 1 },
  { variantId: 6, productId: 6, productName: "Yog' 1 L", unit: '1 L', defaultPrice: 22000, unitPrice: 22000, quantity: 1 },
  { variantId: 7, productId: 7, productName: 'Guruch 1 kg', unit: '1 kg', defaultPrice: 15000, unitPrice: 15000, quantity: 2 },
  { variantId: 8, productId: 8, productName: 'Tuxum (10 dona)', unit: '10 dona', defaultPrice: 18000, unitPrice: 18000, quantity: 1 },
  { variantId: 9, productId: 9, productName: 'Tuz 1 kg', unit: '1 kg', defaultPrice: 3000, unitPrice: 3000, quantity: 1 },
  { variantId: 10, productId: 10, productName: 'Makaron 500 g', unit: '500 g', defaultPrice: 8000, unitPrice: 8000, quantity: 1 },
];

export const CANONICAL_CUSTOMER: SelectedCustomer = {
  id: 1,
  name: 'Ali Valiyev',
  phoneNumber: '+998 90 123 45 67',
};

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, activeTenant } = useAuth();
  const userId = user?.id, tenantId = activeTenant?.id;
  const scope = userId && tenantId ? cartDraftKey(userId, tenantId) : null;
  // Ulgurji 2 exists only for those who may see it: without the right the cart never sells at it,
  // never reports it, and a mode left on (the right taken away) goes back to Ulgurji 1.
  const mayWholesale2 = usePermissions().can('catalog.view_wholesale2');
  const [state, setState] = useState<{ scope: string | null; ready: boolean; id: string; partner: boolean; wholesale2: boolean; payment: PaymentDraft; items: CartItem[]; customer: SelectedCustomer | null; discount: DiscountRequest | null }>({ scope: null, ready: false, id: '', partner: false, wholesale2: false, payment: emptyPayment(), items: [], customer: null, discount: null });
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [restoreVersion, retryRestore] = useState(0);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  const skipInitialWrite = useRef(false);
  useEffect(() => {
    let active = true;
    (async () => {
      await writes.current.catch(() => {});
      try {
        const draft = userId && tenantId ? await readCartDraft(userId, tenantId) : null;
        if (!active) return;
        skipInitialWrite.current = Boolean(draft);
        const identity = draft || newDraft(userId || 1, tenantId || 1);
        setState({ scope, ready: true, id: identity.id, partner: identity.partner || false, wholesale2: Boolean(identity.partner && identity.wholesale2), payment: identity.payment,
          items: draft?.items ?? (isDesignPreview ? CANONICAL_CART_ITEMS.map(i => ({ ...i })) : []),
          customer: draft?.customer ?? (isDesignPreview ? { ...CANONICAL_CUSTOMER } : null),
          discount: parseDiscountRequest(draft?.discount),
        });
        setPersistenceError(null);
      } catch (error) {
        if (active) {
          setState({ scope, ready: false, id: '', partner: false, wholesale2: false, payment: emptyPayment(), items: [], customer: null, discount: null });
          setPersistenceError(failureDetails(error).message || 'Savat qoralamasi yuklanmadi. Qayta urinib ko‘ring.');
        }
      }
    })();
    return () => { active = false; };
  }, [scope, userId, tenantId, restoreVersion]);

  useEffect(() => {
    if (!scope || !userId || !tenantId || state.scope !== scope || !state.ready) return;
    if (skipInitialWrite.current) { skipInitialWrite.current = false; return; }
    const snapshot = JSON.stringify(newDraft(userId, tenantId, state.items, state.customer, { id: state.id, payment: state.payment, partner: state.partner, wholesale2: state.wholesale2, discount: state.discount }));
    const pending = writes.current.catch(() => {}).then(async () => {
      setSaving(true);
      try {
        await AsyncStorage.setItem(scope, snapshot);
        if (currentScope.current === scope) setPersistenceError(null);
      } catch (error) {
        if (currentScope.current === scope) setPersistenceError(failureDetails(error).message || 'Qoralama saqlanmadi.');
        throw error;
      } finally { if (currentScope.current === scope) setSaving(false); }
    });
    writes.current = pending;
    void pending.catch(() => {});
  }, [scope, state, userId, tenantId]);

  const ready = state.scope === scope && state.ready;
  if (ready && state.wholesale2 && !mayWholesale2) {
    // Set while rendering (not in an effect), so not one frame shows the old mode.
    const mode = { partner: state.partner, wholesale2: false };
    setState({ ...state, wholesale2: false, items: state.items.map(item => (
      item.wholesale2Price && item.unitPrice === item.wholesale2Price ? { ...item, unitPrice: priceFor(item, mode) || item.defaultPrice } : item
    )) });
  }
  const wholesale2 = ready && state.wholesale2 && mayWholesale2;
  const current = ready ? state : { items: [], customer: null, discount: null };
  const items = current.items, customer = current.customer;
  const mutate = (update: (previous: typeof state) => typeof state) => {
    if (!ready) throw Error('Savat yuklanishini kuting yoki qoralamani qayta tiklang.');
    setState(previous => (previous.scope !== scope || !previous.ready ? previous : update(previous)));
  };
  const retryPersistence = () => {
    if (!ready) retryRestore(value => value + 1);
    else setState(previous => ({ ...previous }));
  };
  const flushDraft = async () => { await writes.current; };

  const removeItem = (variantId: number) => {
    if (ready && items.length > 0 && items.every(i => i.variantId === variantId)) {
      // The last line goes: an empty cart keeps no receipt discount.
      mutate(previous => ({ ...previous, items: [], discount: null }));
      return;
    }
    mutate(previous => ({ ...previous, items: previous.items.filter(i => i.variantId !== variantId) }));
  };
  const addItem: CartContextType['addItem'] = item => {
    const mixed = mixedCurrencyProblem(items, item.currency);
    if (mixed) throw Error(mixed);
    const mode = { partner: state.partner, wholesale2 };
    const quantity = parseQuantity(item.quantity ?? 1), unitPrice = item.unitPrice ?? priceFor(item, mode);
    if (state.partner && !(priceFor(item, mode) > 0)) throw Error('Tovarga ulgurji narx belgilanmagan.');
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) return;
    mutate(previous => ({ ...previous, items: previous.items.some(i => i.variantId === item.variantId)
      ? previous.items.map(i => i.variantId === item.variantId ? { ...i, quantity: Number(quantityMilli(i.quantity) + quantityMilli(quantity)) / 1000 } : i)
      : [...previous.items, { ...item, quantity, unitPrice }] }));
  };
  const updateQuantity = (variantId: number, quantity: number) => {
    if (!Number.isFinite(quantity)) return;
    if (quantity <= 0) { removeItem(variantId); return; }
    quantity = parseQuantity(quantity);
    mutate(previous => ({ ...previous, items: previous.items.map(i => i.variantId === variantId ? { ...i, quantity } : i) }));
  };
  const updateItemPrice = (variantId: number, unitPrice: number) => {
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return;
    mutate(previous => ({ ...previous, items: previous.items.map(i => i.variantId === variantId ? { ...i, unitPrice } : i) }));
  };
  // The Ombor boxes are a setting, not part of one sale: they stay as they are.
  const clearCart = () => { const fresh = newDraft(userId || 1, tenantId || 1); mutate(previous => ({ ...previous, id: fresh.id, payment: fresh.payment, items: [], customer: null, discount: null })); };
  const setItemDiscount = (variantId: number, discount: DiscountRequest | null) => mutate(previous => ({ ...previous, items: previous.items.map(i => i.variantId === variantId ? { ...i, discount } : i) }));
  const setReceiptDiscount = (discount: DiscountRequest | null) => mutate(previous => ({ ...previous, discount: previous.items.length ? discount : null }));
  // The cashier empties the cart without a sale; nothing is reported anywhere.
  const discardCart = () => { clearCart(); };
  const setPayment = (patch: Partial<PaymentDraft>) => mutate(previous => ({ ...previous, payment: { ...previous.payment, ...patch } }));
  // A chosen customer takes the place of one being typed in for saving.
  const setCustomer = (value: SelectedCustomer | null) => mutate(previous => ({ ...previous, customer: value, payment: { ...previous.payment, ...(value ? { newCustomer: undefined } : {}), dueDate: previous.customer?.id === value?.id ? previous.payment.dueDate : value?.debtDueDate || '' } }));
  const loadCanonicalFixture = () => {
    if (!isDesignPreview && process.env.NODE_ENV !== 'test') return;
    mutate(previous => ({ ...previous, items: CANONICAL_CART_ITEMS.map(i => ({ ...i })), customer: { ...CANONICAL_CUSTOMER } }));
  };
  // Lines still at one of their own prices follow the new mode; a price typed by hand stays.
  const setPriceMode = (next: PriceMode) => {
    const mode = { partner: next.partner, wholesale2: next.partner && next.wholesale2 && mayWholesale2 };
    const missing = mode.partner ? items.find(item => !(priceFor(item, mode) > 0)) : undefined;
    if (missing) throw Error(`Savatdagi «${missing.productName}» tovarida ulgurji narx yo‘q: uni savatdan olib, katalogdan qayta qo‘shing.`);
    mutate(previous => ({ ...previous, ...mode, items: previous.items.map(item => (
      [item.defaultPrice, item.partnerPrice, item.wholesale2Price].includes(item.unitPrice) ? { ...item, unitPrice: priceFor(item, mode) } : item
    )) }));
  };
  const setPartner = (partner: boolean) => setPriceMode({ partner, wholesale2: false });
  const totalQuantity = Number(items.reduce((sum, item) => sum + quantityMilli(item.quantity), 0n)) / 1000;
  const totalAmount = Number(items.reduce((sum, item) => sum + taxLine(item.quantity, item.unitPrice, { is_vat_payer: false, vat_rate: '0.00', price_includes_vat: true }).totalMinor, 0n)) / 100;
  return <CartContext.Provider value={{ partner: ready ? state.partner : false, wholesale2, setPartner, setPriceMode, cartId: state.scope === scope ? state.id : '', payment: ready ? state.payment : emptyPayment(), setPayment, ready, saving, persistenceError, retryPersistence, flushDraft, items, customer, totalQuantity, totalTypes: items.length, totalAmount, addItem, updateQuantity, updateItemPrice, removeItem, clearCart, discardCart, setCustomer, setItemDiscount, receiptDiscount: ready ? state.discount : null, setReceiptDiscount, loadCanonicalFixture }}>{children}</CartContext.Provider>;
};

export const useCart = () => useContext(CartContext);
