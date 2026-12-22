import * as Crypto from 'expo-crypto';
import type { CartItem, SelectedCustomer } from './CartContext';
import { scopedKey, getServerScope } from '../../api/environment';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isIsoDate } from '../../domain/date';
import { parseDiscountRequest, type DiscountRequest } from './discounts';
import { isNewCustomerDraft, type NewCustomerDraft } from '../checkout/newCustomer';

/**
 * `parts` holds a mixed receipt's cash, card, credit and bonus points (F-04, F-10) while they are
 * typed. `bonus` is optional: a draft written before bonus points has none, and no points is
 * exactly what an absent part means.
 * `newCustomer` is the customer this sale will save, while they are typed; absent when nobody is.
 */
export interface PaymentDraft { method: 'cash' | 'card' | 'debt' | 'mixed'; cashReceived: string; dueDate: string; parts?: { cash: string; card: string; debt: string; bonus?: string }; newCustomer?: NewCustomerDraft; }
export const emptyPayment = (): PaymentDraft => ({ method: 'cash', cashReceived: '', dueDate: '' });
export interface CartDraft {
  version: 3; id: string; payment: PaymentDraft; server: string; userId: number; tenantId: number;
  items: CartItem[]; customer: SelectedCustomer | null; partner?: boolean;
  /** Ulgurji 2, the second Ombor box (phone 2.2.7); only with `partner`. */
  wholesale2?: boolean;
  /** The discount on the whole receipt (F-03); lines keep their own on the items. */
  discount?: DiscountRequest | null;
}
export const cartDraftKey = (userId: number, tenantId: number) => scopedKey('cart', userId, tenantId);
export function validateCartDraft(input: unknown, userId: number, tenantId: number): CartDraft {
  const draft = input as CartDraft;
  if (!draft || ![2, 3].includes(draft.version) || draft.server !== getServerScope() || draft.userId !== userId || draft.tenantId !== tenantId || !Array.isArray(draft.items)) throw Error('Qoralama manbasi yoki talqini tasdiqlanmadi. Ma’lumot saqlab qolindi.');
  const variants = new Set();
  for (const item of draft.items) {
    if (!item || !Number.isInteger(item.variantId) || item.variantId < 1 || !Number.isInteger(item.productId) || item.productId < 1 || typeof item.productName !== 'string' || !item.productName || typeof item.unit !== 'string'
      || typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0 || Math.abs(Math.round(item.quantity * 1000) - item.quantity * 1000) > 0.000001
      || typeof item.unitPrice !== 'number' || !Number.isFinite(item.unitPrice) || item.unitPrice <= 0 || typeof item.defaultPrice !== 'number' || !Number.isFinite(item.defaultPrice) || item.defaultPrice < 0 || variants.has(item.variantId)
      || item.discount != null && !parseDiscountRequest(item.discount)) throw Error('Qoralamadagi tovar ma’lumotini tekshirish kerak. Asl nusxa o‘zgartirilmadi.');
    variants.add(item.variantId);
  }
  if (draft.customer && (!Number.isInteger(draft.customer.id) || draft.customer.id < 1 || typeof draft.customer.name !== 'string')) throw Error('Qoralamadagi mijoz tasdiqlanmadi.');
  if (draft.customer && (draft.customer.debtDueDate != null && !isIsoDate(draft.customer.debtDueDate) || draft.customer.targetTenantId != null && (!Number.isSafeInteger(draft.customer.targetTenantId) || draft.customer.targetTenantId < 1) || draft.customer.targetTenantName !== undefined && typeof draft.customer.targetTenantName !== 'string')) throw Error('Qoralamadagi mijozning B2B yoki sana ma’lumotlari tasdiqlanmadi. Asl nusxa saqlandi.');
  if (draft.version === 3 && (typeof draft.id !== 'string' || !draft.id || !draft.payment || !['cash', 'card', 'debt', 'mixed'].includes(draft.payment.method) || typeof draft.payment.cashReceived !== 'string' || typeof draft.payment.dueDate !== 'string')) throw Error('To‘lov qoralamasi tasdiqlanmadi. Asl nusxa saqlandi.');
  if (draft.version === 3 && draft.payment.parts != null && (typeof draft.payment.parts !== 'object'
    || (['cash', 'card', 'debt'] as const).some(kind => typeof draft.payment.parts![kind] !== 'string')
    || (draft.payment.parts.bonus !== undefined && typeof draft.payment.parts.bonus !== 'string'))) throw Error('Aralash to‘lov qoralamasi tasdiqlanmadi. Asl nusxa saqlandi.');
  if (draft.version === 3 && draft.payment.newCustomer !== undefined && !isNewCustomerDraft(draft.payment.newCustomer)) throw Error('Qoralamadagi yangi mijoz tasdiqlanmadi. Asl nusxa saqlandi.');
  if (draft.discount != null && !parseDiscountRequest(draft.discount)) throw Error('Qoralamadagi chek chegirmasi tasdiqlanmadi. Asl nusxa saqlandi.');
  return draft.version === 3 ? draft : newDraft(userId, tenantId, draft.items, draft.customer, { partner: draft.partner });
}
export function newDraft(userId: number, tenantId: number, items: CartItem[] = [], customer: SelectedCustomer | null = null, options: Partial<Pick<CartDraft, 'id' | 'payment' | 'partner' | 'wholesale2' | 'discount'>> = {}): CartDraft {
  return { version: 3, id: options.id || Crypto.randomUUID(), payment: options.payment || emptyPayment(), partner: options.partner || false, ...(options.partner && options.wholesale2 ? { wholesale2: true } : {}), server: getServerScope(), userId, tenantId, items, customer, ...(options.discount ? { discount: options.discount } : {}) };
}
export async function readCartDraft(userId: number, tenantId: number): Promise<CartDraft | null> {
  const raw = await AsyncStorage.getItem(cartDraftKey(userId, tenantId));
  if (raw === null) return null;
  const parsed = JSON.parse(raw), draft = validateCartDraft(parsed, userId, tenantId);
  if (parsed.version === 2) {
    await AsyncStorage.setItem(cartDraftKey(userId, tenantId) + ':migration-v2', raw);
    await AsyncStorage.setItem(cartDraftKey(userId, tenantId), JSON.stringify(draft));
  }
  return draft;
}
export async function readLegacyCart(userId: number, tenantId: number): Promise<unknown> {
  const raw = await AsyncStorage.getItem('ilbi_cart_draft:' + userId + ':' + tenantId);
  return raw ? JSON.parse(raw) : null;
}
