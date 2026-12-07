import { parseTaxSettings, taxLine, type TaxSettings } from '../../domain/tax';
import { quantityMilli } from '../../domain/quantity';
import { parseMoney } from '../../domain/money';
import type { CartItem } from '../cart/CartContext';
import { cartPlanLines, isGiven, planCart, type DiscountRequest } from '../cart/discounts';
import { parseVariant, type CatalogVariant } from '../catalog/model';
/** What the till's discounts take off (F-03), as the receipt will show it; null when there are none. */
export interface QuoteDiscount { totalBefore: number; lines: number; receipt: number; amount: number; }
export interface RetailQuote { totalAmount: number; subtotalAmount: number; taxAmount: number; settings: TaxSettings; warnings: string[]; warningKey: string; discount: QuoteDiscount | null; }
/** The cart's discounts: the receipt's own and the most percent a line may lose (null: no limit). */
export interface QuoteDiscounts { receipt?: DiscountRequest | null; limit?: string | null; }
export function buildRetailQuote(items: CartItem[], currentVariants: unknown[], receiptSettings: unknown, partner = false, discounts: QuoteDiscounts = {}): RetailQuote {
  if (!items.length || items.length > 100) throw Error('Chekda 1 tadan 100 tagacha tovar bo‘lishi kerak.');
  const settings = parseTaxSettings(receiptSettings);
  const variants = new Map<number, CatalogVariant>(currentVariants.map(raw => { const row = parseVariant(raw); return [row.id, row]; }));
  let total = 0n, net = 0n, tax = 0n;
  const warnings: string[] = [], seen = new Set<number>();
  for (const item of items) {
    const variant = variants.get(item.variantId);
    if (!variant || variant.product !== item.productId || seen.has(item.variantId)) throw Error(item.productName + ': tovarni katalogdan qayta tekshiring.');
    seen.add(item.variantId);
    if (variant.currency !== 'UZS' || item.currency === 'USD') throw Error(item.productName + ': USD tovar POS savdosiga qo‘shilmaydi.');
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
  if (!isGiven(receipt) && !items.some(item => isGiven(item.discount))) {
    return { ...base, totalAmount: Number(total) / 100, subtotalAmount: Number(net) / 100, taxAmount: Number(tax) / 100, discount: null };
  }
  // Discounts come off before VAT, line by line, exactly as the server will count them.
  const plan = planCart(cartPlanLines(items), receipt, settings, discounts.limit ?? null);
  if (plan.problem) throw Error(plan.problem.message);
  return {
    ...base, totalAmount: plan.total, subtotalAmount: plan.net, taxAmount: plan.tax,
    discount: plan.saved.amount > 0 ? { totalBefore: plan.totalBefore, lines: plan.saved.lines, receipt: plan.saved.receipt, amount: plan.saved.amount } : null,
  };
}
