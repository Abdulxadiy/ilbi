import { parseTaxSettings, taxLine, type TaxSettings } from '../../domain/tax';
import { quantityMilli } from '../../domain/quantity';
import { parseMoney } from '../../domain/money';
import type { CartItem } from '../cart/CartContext';
import { cartPlanLines, isGiven, planCart, type DiscountRequest } from '../cart/discounts';
import { parseVariant, type CatalogVariant } from '../catalog/model';
import { cartCurrency } from '../cart/currency';
/** What the till's discounts take off (F-03), as the receipt will show it; null when there are none. */
export interface QuoteDiscount { totalBefore: number; lines: number; receipt: number; amount: number; }
/** What the shop's promotions took off this cart (F-11), as the receipt will show it. */
export interface QuotePromotion { amount: number; before: number; }
export interface RetailQuote {
  totalAmount: number; subtotalAmount: number; taxAmount: number; settings: TaxSettings; warnings: string[]; warningKey: string;
  discount: QuoteDiscount | null; promotion: QuotePromotion | null;
}
/**
 * The cart's discounts: the receipt's own and the most percent a line may lose (null: no limit).
 * `promoOffs` is what the server's promotion quote took off each line (F-11), by variant id.
 */
export interface QuoteDiscounts { receipt?: DiscountRequest | null; limit?: string | null; promoOffs?: Record<number, number> | null; }
export function buildRetailQuote(items: CartItem[], currentVariants: unknown[], receiptSettings: unknown, partner = false, discounts: QuoteDiscounts = {}): RetailQuote {
  if (!items.length || items.length > 100) throw Error('Chekda 1 tadan 100 tagacha tovar bo‘lishi kerak.');
  const settings = parseTaxSettings(receiptSettings);
  const variants = new Map<number, CatalogVariant>(currentVariants.map(raw => { const row = parseVariant(raw); return [row.id, row]; }));
  let total = 0n, net = 0n, tax = 0n;
  const warnings: string[] = [], seen = new Set<number>(), currency = cartCurrency(items);
  for (const item of items) {
    const variant = variants.get(item.variantId);
    if (!variant || variant.product !== item.productId || seen.has(item.variantId)) throw Error(item.productName + ': tovarni katalogdan qayta tekshiring.');
    seen.add(item.variantId);
    if (variant.currency !== currency || (item.currency || 'UZS') !== currency) throw Error(item.productName + ': valyutasi o‘zgargan. Tovarni savatdan olib, qayta qo‘shing.');
    const required = quantityMilli(item.quantity), available = quantityMilli(variant.stock_quantity, true);
    if (required > available) throw Error(item.productName + ': qoldiq yetarli emas. Mavjud: ' + variant.stock_quantity + ', savatda: ' + item.quantity + '.');
    if (partner && parseMoney(variant.price_partner) <= 0) throw Error(item.productName + ': ulgurji narx belgilanmagan.');
    if (parseMoney(item.unitPrice) <= 0) throw Error(item.productName + ': sotuv narxini tekshiring.');
    for (const batch of variant.expired_batches || []) warnings.push(item.productName + ': ' + (batch.batch_code || 'Partiya') + ' — ' + (batch.expires_on || '—') + ' (' + batch.quantity + ')');
    const line = taxLine(item.quantity, item.unitPrice, settings);
    total += line.totalMinor; net += line.netMinor; tax += line.taxMinor;
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Jami summa qurilmadagi aniq hisoblash chegarasidan tashqarida.');
  const base = { settings, warnings, warningKey: JSON.stringify(warnings) };
  const receipt = discounts.receipt ?? null;
  // F-11: what the shop's promotions took off each line, as the server quoted it for this cart.
  const promoOffs = new Map<number, number>(
    Object.entries(discounts.promoOffs || {})
      .map(([key, value]) => [Number(key), Number(value) || 0] as [number, number])
      .filter(([key, value]) => key > 0 && value > 0),
  );
  if (!isGiven(receipt) && !items.some(item => isGiven(item.discount)) && !promoOffs.size) {
    return { ...base, totalAmount: Number(total) / 100, subtotalAmount: Number(net) / 100, taxAmount: Number(tax) / 100, discount: null, promotion: null };
  }
  // Promotions come off first, then the discounts, all before VAT, exactly as the server counts them.
  const plan = planCart(cartPlanLines(items, null, promoOffs), receipt, settings, discounts.limit ?? null, currency);
  if (plan.problem) throw Error(plan.problem.message);
  const promotion = [...plan.lines.values()].reduce((sum, line) => sum + (line.full - line.gross), 0);
  return {
    ...base, totalAmount: plan.total, subtotalAmount: plan.net, taxAmount: plan.tax,
    discount: plan.saved.amount > 0 ? { totalBefore: plan.totalBefore, lines: plan.saved.lines, receipt: plan.saved.receipt, amount: plan.saved.amount } : null,
    promotion: promotion > 0 ? { amount: Math.round(promotion * 100) / 100, before: Math.round((plan.totalBefore + promotion) * 100) / 100 } : null,
  };
}
