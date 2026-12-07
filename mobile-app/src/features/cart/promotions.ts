// Till promotions (F-11), as the server plans them (backend apps/sales/promotions.py) and the web
// till shows them (frontend utils/promotions.js). The phone asks sales/pos-promotions/quote/ what
// the cart gets, shows it, and sends the quote's claim back with the sale; the server counts again
// and refuses with 409 "promotions_changed" when a promotion started, ended or changed meanwhile,
// so a receipt always carries what the cashier showed. Discounts (discounts.ts) come off what the
// promotions left. Everything the server sends is read field by field: a row that does not read is
// left out, so a stale or broken answer can only mean "no promotion", never a wrong price.
import { failureDetails } from '../../api/errors';
import { formatPercent, itemDiscountView, saleDiscountView, scaled } from './discounts';

export interface PromotionEffect {
  id: number; name: string; kind: 'gift' | 'percent'; off: number; freeQuantity: number | null; percent: number | null;
}
export interface PromotionQuoteLine { variant: number; off: number; amount: number; freeQuantity: number | null; items: PromotionEffect[]; }
export interface PromotionHint { key: string; text: string; variant: number | null; quantity: number | null; add: boolean; }
/** What the till shows and sends back. `claim` stays exactly as the server wrote it. */
export interface PromotionQuote {
  lines: PromotionQuoteLine[]; claim: unknown[]; hints: PromotionHint[]; off: number; amount: number; offText: string;
}

export const EMPTY_QUOTE: PromotionQuote = { lines: [], claim: [], hints: [], off: 0, amount: 0, offText: '0.00' };

const money = (value: unknown): number | null => { const minor = scaled(value, 2); return minor === null ? null : Number(minor) / 100; };
const quantity = (value: unknown): number | null => { const minor = scaled(value, 3); return minor === null ? null : Number(minor) / 1000; };
const whole = (value: unknown): number | null => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);
const row = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const fixed = (value: unknown, places: number) => {
  const minor = scaled(value, places);
  if (minor === null) return null;
  const text = minor.toString().padStart(places + 1, '0');
  return `${text.slice(0, -places)}.${text.slice(-places)}`;
};

/**
 * The cart as the quote endpoint reads it: "variant:quantity:price" joined by commas, lines in
 * variant order. A line with no quantity or price is left out: it is not sold yet.
 */
export function cartQuery(items: { variantId: number; quantity: number | string; unitPrice: number | string }[]) {
  return items
    .map(item => ({ key: Number(item.variantId), quantity: fixed(item.quantity, 3), price: fixed(item.unitPrice, 2) }))
    .filter(line => line.key > 0 && line.quantity && Number(line.quantity) > 0 && line.price && Number(line.price) > 0)
    .sort((a, b) => a.key - b.key)
    .map(line => `${line.key}:${line.quantity!.replace(/\.?0+$/, '')}:${line.price}`)
    .join(',');
}

const effect = (raw: unknown): PromotionEffect | null => {
  const value = row(raw);
  const id = whole(value?.id), off = money(value?.off);
  if (!value || id === null || off === null || (value.kind !== 'gift' && value.kind !== 'percent')) return null;
  return {
    id, name: typeof value.name === 'string' ? value.name : 'Aksiya', kind: value.kind, off,
    freeQuantity: value.free_quantity == null ? null : quantity(value.free_quantity),
    percent: value.percent == null ? null : money(value.percent),
  };
};

/** The server's answer, read field by field; anything that does not read is left out. */
export function parsePromotionQuote(raw: unknown): PromotionQuote {
  const value = row(raw);
  if (!value) return EMPTY_QUOTE;
  const lines: PromotionQuoteLine[] = [];
  for (const entry of Array.isArray(value.lines) ? value.lines : []) {
    const line = row(entry);
    const variant = whole(line?.variant), off = money(line?.off), amount = money(line?.amount);
    if (!line || variant === null || off === null || amount === null || off <= 0) continue;
    const items = (Array.isArray(line.items) ? line.items : []).map(effect).filter((item): item is PromotionEffect => item !== null);
    lines.push({ variant, off, amount, freeQuantity: line.free_quantity == null ? null : quantity(line.free_quantity), items });
  }
  const hints: PromotionHint[] = [];
  for (const [index, entry] of (Array.isArray(value.hints) ? value.hints : []).entries()) {
    const hint = row(entry);
    if (!hint || typeof hint.text !== 'string') continue;
    const variant = whole(hint.variant), count = quantity(hint.quantity);
    hints.push({
      key: `${whole(hint.promotion) ?? 0}-${variant ?? 'cart'}-${index}`, text: hint.text, variant, quantity: count,
      add: hint.add === true && variant !== null && count !== null && count > 0,
    });
  }
  const off = money(value.off) ?? 0, amount = money(value.amount) ?? 0;
  return { lines, claim: Array.isArray(value.claim) ? value.claim : [], hints, off, amount, offText: fixed(value.off, 2) ?? '0.00' };
}

/** What promotions took off each line's quantity × price (so'm), by variant id. */
export function quoteOffs(quote: PromotionQuote | null): Map<number, number> {
  return new Map((quote?.lines || []).map(line => [line.variant, line.off]));
}

/** The quote's lines by variant id. */
export function quoteLines(quote: PromotionQuote | null): Map<number, PromotionQuoteLine> {
  return new Map((quote?.lines || []).map(line => [line.variant, line]));
}

const plainQuantity = (value: number | null) => (value === null ? '' : String(Math.round(value * 1000) / 1000));

/** One promotion on a line, as the till and the receipts say it. */
export function effectLabel(item: PromotionEffect | null | undefined) {
  if (!item) return '';
  return item.kind === 'gift'
    ? `${plainQuantity(item.freeQuantity)} dona sovg‘a — «${item.name}»`
    : `«${item.name}»: −${formatPercent(item.percent)}%`;
}

/** What a quote line's promotions say, one label per promotion. */
export function lineLabels(line: { items?: PromotionEffect[] } | null | undefined) {
  return (line?.items || []).map(effectLabel);
}

/** True when the server refused a sale because its promotions changed (nothing was saved). */
export function isPromotionsChanged(error: unknown) {
  const details = failureDetails(error);
  const data = details.data as { code?: unknown; promotions?: unknown } | null | undefined;
  return details.status === 409 && data?.code === 'promotions_changed' && Boolean(row(data?.promotions));
}

/** The fresh quote the 409 carried, or the empty quote. */
export function changedQuote(error: unknown): PromotionQuote {
  const data = failureDetails(error).data as { promotions?: unknown } | null | undefined;
  return parsePromotionQuote(data?.promotions);
}

const cents = (value: number) => Math.round(value * 100) / 100;

const savedPromotion = (value: unknown) => {
  const promotion = row(value);
  const amount = money(promotion?.amount);
  if (!promotion || amount === null || amount <= 0) return null;
  const items = (Array.isArray(promotion.items) ? promotion.items : []).map(effect).filter((item): item is PromotionEffect => item !== null);
  return { amount, items };
};

/** What a saved sale says about its promotions, for receipts and documents; null without any. */
export function salePromotionView(sale: { promotion?: unknown } | null | undefined) {
  const promotion = savedPromotion(sale?.promotion);
  if (!promotion) return null;
  return {
    amount: promotion.amount,
    items: promotion.items.map(item => ({
      ...item,
      label: item.kind === 'gift'
        ? `${item.name} (${plainQuantity(item.freeQuantity)} dona sovg‘a)`
        : `${item.name} (−${formatPercent(item.percent)}%)`,
    })),
  };
}

/** A sold line's promotions: the line before them and what they took off; null without any. */
export function itemPromotionView(item: { total_price?: unknown; discount?: unknown; promotion?: unknown } | null | undefined) {
  const promotion = savedPromotion(item?.promotion);
  if (!promotion) return null;
  const discount = itemDiscountView(item);
  const free = promotion.items.reduce((sum, effect) => sum + (effect.freeQuantity || 0), 0);
  return {
    // quantity × price as the customer would have paid without any promotion or discount. A
    // discounted line's gross already counts its own discount and its share of the receipt's.
    gross: cents((discount ? discount.gross : money(item?.total_price) ?? 0) + promotion.amount),
    amount: promotion.amount,
    free,
    labels: promotion.items.map(effectLabel),
  };
}

/**
 * What came off a saved receipt, for its footer: the sum before promotions and discounts, the
 * promotions, then the discounts as saleDiscountView gives them. Null when nothing came off.
 */
export function receiptDeductions(sale: { total_amount?: unknown; promotion?: unknown; discount?: unknown } | null | undefined) {
  const promotion = salePromotionView(sale);
  const discount = saleDiscountView(sale);
  if (!promotion && !discount) return null;
  return {
    label: promotion && discount ? 'Aksiya va chegirmasiz' : promotion ? 'Aksiyasiz' : 'Chegirmasiz',
    before: cents((money(sale?.total_amount) ?? 0) + (promotion?.amount ?? 0) + (discount?.amount ?? 0)),
    promotion,
    discount,
  };
}

/**
 * A saved line's deductions: quantity × price as sold before any (gross), its promotions in one
 * row (labels joined, the whole saving) and its own discount. Null when nothing came off.
 */
export function lineDeductions(item: { total_price?: unknown; discount?: unknown; promotion?: unknown } | null | undefined) {
  const promotion = itemPromotionView(item);
  const discount = itemDiscountView(item);
  if (!promotion && !discount) return null;
  return {
    gross: cents((discount ? discount.gross : money(item?.total_price) ?? 0) + (promotion?.amount ?? 0)),
    promotion: promotion ? { amount: promotion.amount, text: `Aksiya: ${promotion.labels.join('; ')}` } : null,
    discount: discount && discount.line > 0 ? { amount: discount.line, label: discount.lineLabel } : null,
  };
}
