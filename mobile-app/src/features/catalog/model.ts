import { parseMoney } from '../../domain/money';
import type { CartItem } from '../cart/CartContext';
export interface CatalogVariant {
  id: number; product: number; product_name: string; name: string; unit: string;
  price_recommended: string | number; price_min: string | number; price_partner: string | number;
  barcode: string | null; stock_quantity: string | number; currency: 'UZS' | 'USD';
  is_active?: boolean; sku?: string; mxik?: string | null; package_code?: string | null;
  /** The stock at which it turns red (platform v2.2.5): its own minimum or its category's; null when it has none. */
  min_quantity?: string | null;
  category_id?: number | null; category_name?: string; image?: string | null; images?: string[];
  expired_batches?: { batch_id?: number; batch_code?: string; expires_on?: string; quantity?: string; days_left?: number; status?: string }[];
  /** The product card (v2.0.0): null when nothing beyond the basics was filled in; older servers leave it out. */
  card?: { article?: string; is_weighted?: boolean; plu?: number | null; extra_barcodes?: string[] } | null;
  /** Set only when the search was a scale's code: the weight it carries, in kg. */
  scale_quantity?: string | null;
}
/** The weight a scale code carried, or null: only a positive number up to 3 decimals counts. */
export function scaleQuantityOf(value: CatalogVariant): number | null {
  const raw = value.scale_quantity;
  if (typeof raw !== 'string' || !/^\d{1,6}(\.\d{1,3})?$/.test(raw)) return null;
  const kg = Number(raw);
  return kg > 0 ? kg : null;
}
export function parseVariant(value: any): CatalogVariant {
  if (!value || !Number.isInteger(value.id) || value.id < 1 || !Number.isInteger(value.product) || value.product < 1 || typeof value.product_name !== 'string' || typeof value.unit !== 'string' || !['UZS', 'USD'].includes(value.currency)) throw Error('Serverdagi tovar ma’lumotlari tasdiqlanmadi.');
  // price_min is Ulgurji 2 since platform v2.2.0: "0.00" for those who may not see it.
  for (const key of ['price_recommended', 'price_partner']) parseMoney(value[key]);
  if (value.price_min != null) parseMoney(value.price_min);
  if (!Number.isFinite(Number(value.stock_quantity))) throw Error('Tovar qoldig‘i tasdiqlanmadi.');
  return value;
}
/**
 * The owner's sale prices (platform v2.2.0): Sotuv narxi; Ulgurji 1 with a tap on the Ombor box;
 * Ulgurji 2, the cheapest, by holding that box (only for those allowed to see it). Goods without an
 * Ulgurji 2 sell at Ulgurji 1.
 */
export type PriceMode = { partner: boolean; wholesale2: boolean };
export const RETAIL: PriceMode = { partner: false, wholesale2: false };
export function priceFor(prices: { defaultPrice: number; partnerPrice?: number; wholesale2Price?: number }, mode: PriceMode): number {
  if (!mode.partner) return prices.defaultPrice;
  if (mode.wholesale2 && (prices.wholesale2Price || 0) > 0) return prices.wholesale2Price!;
  return prices.partnerPrice || 0;
}
/** The name of the price a row sells at in this mode. */
export function priceLabel(prices: { partnerPrice?: number; wholesale2Price?: number }, mode: PriceMode): string {
  if (!mode.partner) return 'Sotuv narxi';
  return mode.wholesale2 && (prices.wholesale2Price || 0) > 0 ? 'Ulgurji 2' : 'Ulgurji 1';
}
/**
 * The shop price a typed price went under, or null. The owner's rule: the cashier may sell at any
 * price, so this is only pointed out and never refused, whatever their discount right or limit.
 */
export function lowPrice(price: number, prices: { defaultPrice: number; partnerPrice?: number; wholesale2Price?: number }, mode: PriceMode): { name: string; price: number } | null {
  const list = priceFor(prices, mode) || prices.defaultPrice, wholesale = prices.partnerPrice || 0;
  if (!(price > 0) || !(list > 0) || price >= list) return null;
  if (wholesale > 0 && wholesale < list && price < wholesale) return { name: 'Ulgurji 1', price: wholesale };
  return { name: priceLabel(prices, mode), price: list };
}
/** A goods row's three sale prices, as numbers. */
export function variantPrices(item: CatalogVariant) {
  return { defaultPrice: parseMoney(item.price_recommended), partnerPrice: parseMoney(item.price_partner), wholesale2Price: item.price_min == null ? 0 : parseMoney(item.price_min) };
}
export function variantToCart(value: CatalogVariant, mode: PriceMode | boolean = RETAIL): Omit<CartItem, 'quantity' | 'unitPrice'> {
  const item = parseVariant(value);
  const prices = variantPrices(item), current = typeof mode === 'boolean' ? { partner: mode, wholesale2: false } : mode;
  if (priceFor(prices, current) <= 0) throw Error(current.partner ? 'Tovarga ulgurji narx belgilanmagan.' : 'Tovarga avval sotuv narxini belgilang.');
  return { variantId: item.id, productId: item.product, productName: item.product_name, variantName: item.name,
    unit: item.unit, ...prices, barcode: item.barcode || undefined, imageUrl: catalogPhoto(item) || undefined,
    currency: item.currency,
  };
}

/** A goods row's photo: its own, or the first one in the product's gallery. */
export function catalogPhoto(item: Pick<CatalogVariant, 'image' | 'images'>): string | null {
  const first = Array.isArray(item.images) ? item.images.find(url => typeof url === 'string' && url) : undefined;
  return item.image || first || null;
}
