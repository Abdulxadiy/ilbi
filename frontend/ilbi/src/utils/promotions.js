// Till promotions (F-11). The server works them out (apps/sales/promotions.py): the till asks
// what the cart gets (sales/pos-promotions/quote/), shows it, and sends the quote's claim back
// with the sale. The server counts again and answers 409 "promotions_changed" with a fresh
// quote when a promotion started, ended or changed meanwhile, so a receipt always carries what
// the cashier showed. Discounts (discounts.js) then come off what the promotions left.
import { formatPercent, itemDiscountView, saleDiscountView, scaled } from './discounts.js';
import { formatNumber } from './displayFormat.js';

export const EMPTY_QUOTE = Object.freeze({ lines: [], claim: [], hints: [], off: '0.00', amount: '0.00' });

const fixed = (value, places) => {
  const scaledValue = scaled(value, places);
  if (scaledValue === null) return null;
  const text = scaledValue.toString().padStart(places + 1, '0');
  return `${text.slice(0, -places)}.${text.slice(-places)}`;
};

/**
 * The cart as the quote endpoint reads it: "variant:quantity:price" joined by commas, lines in
 * variant order. Lines with no quantity or price are left out: they are not sold yet.
 */
export function cartQuery(lines) {
  return [...lines]
    .map((line) => ({ key: Number(line.key), quantity: fixed(line.quantity, 3), price: fixed(line.price, 2) }))
    .filter((line) => line.key > 0 && line.quantity && Number(line.quantity) > 0 && line.price && Number(line.price) > 0)
    .sort((a, b) => a.key - b.key)
    .map((line) => `${line.key}:${line.quantity.replace(/\.?0+$/, '')}:${line.price}`)
    .join(',');
}

/** What promotions take off each line's quantity × price (so‘m), by variant id. */
export function quoteOffs(quote) {
  const offs = new Map();
  for (const line of quote?.lines || []) offs.set(Number(line.variant), Number(line.off) || 0);
  return offs;
}

/** The quote's lines by variant id. */
export function quoteLines(quote) {
  return new Map((quote?.lines || []).map((line) => [Number(line.variant), line]));
}

const plainQuantity = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 1000) / 1000) : String(value ?? '');
};

/** One promotion on a line, as the till and the receipts say it. */
export function effectLabel(effect) {
  if (!effect) return '';
  if (effect.kind === 'gift') {
    return `${plainQuantity(effect.free_quantity)} dona sovg‘a — «${effect.name}»`;
  }
  return `«${effect.name}»: −${formatPercent(effect.percent)}%`;
}

/** What a quote line or a sold line's promotion says, one label per promotion. */
export function lineLabels(promotion) {
  return (promotion?.items || []).map(effectLabel);
}

/** The suggestions a quote makes ("add one more and get one free"), keyed for React. */
export function quoteHints(quote) {
  return (quote?.hints || []).map((hint, index) => ({
    key: `${hint.promotion}-${hint.variant ?? 'cart'}-${index}`,
    text: hint.text,
    variant: hint.variant ? Number(hint.variant) : null,
    quantity: hint.quantity ? Number(hint.quantity) : null,
    add: Boolean(hint.add && hint.variant && hint.quantity),
  }));
}

/** True when the server refused a sale because its promotions changed (it sends a new quote). */
export function isPromotionsChanged(error) {
  return error?.status === 409 && error?.data?.code === 'promotions_changed' && Boolean(error.data.promotions);
}

/** What a saved sale says about its promotions, for receipts and documents; null without any. */
export function salePromotionView(sale) {
  const promotion = sale?.promotion;
  if (!promotion || !(Number(promotion.amount) > 0)) return null;
  return {
    amount: Number(promotion.amount),
    items: (promotion.items || []).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      off: Number(item.off),
      label: item.kind === 'gift'
        ? `${item.name} (${plainQuantity(item.free_quantity)} dona sovg‘a)`
        : `${item.name} (−${formatPercent(item.percent)}%)`,
    })),
  };
}

/** A sold line's promotions: the line before them and what they took off; null without any. */
export function itemPromotionView(item) {
  const promotion = item?.promotion;
  if (!promotion || !(Number(promotion.amount) > 0)) return null;
  const discount = Number(item?.discount?.amount) || 0;
  const free = (promotion.items || []).reduce((sum, row) => sum + (Number(row.free_quantity) || 0), 0);
  return {
    // quantity × price as the customer would have paid it without any promotion or discount.
    gross: Number(item.total_price) + discount + Number(promotion.amount),
    amount: Number(promotion.amount),
    free,
    labels: lineLabels(promotion),
  };
}

const cents = (value) => Math.round(value * 100) / 100;

/**
 * What came off a saved receipt, for its footer: the sum before promotions and discounts, the
 * promotions, then the discounts as saleDiscountView gives them. Null when nothing came off.
 */
export function receiptDeductions(sale) {
  const promotion = salePromotionView(sale);
  const discount = saleDiscountView(sale);
  if (!promotion && !discount) return null;
  const promoAmount = promotion?.amount || 0;
  return {
    label: promotion && discount ? 'Aksiya va chegirmasiz' : promotion ? 'Aksiyasiz' : 'Chegirmasiz',
    before: cents(Number(sale.total_amount || 0) + promoAmount + (discount?.amount || 0)),
    promotion,
    discount,
  };
}

/**
 * A saved line's deductions: quantity × price as sold before any (gross), its promotions in one
 * row (labels joined, the whole saving) and its own discount. Null when nothing came off.
 */
export function lineDeductions(item) {
  const promotion = itemPromotionView(item);
  const discount = itemDiscountView(item);
  if (!promotion && !discount) return null;
  return {
    gross: cents(Number(item.total_price || 0) + (promotion?.amount || 0) + (Number(item?.discount?.amount) || 0)),
    promotion: promotion ? { amount: promotion.amount, text: `Aksiya: ${promotion.labels.join('; ')}` } : null,
    discount: discount && discount.line > 0 ? { amount: discount.line, label: discount.lineLabel } : null,
  };
}

/** "−12 000 UZS" for a saving. */
export const savedText = (value) => `−${formatNumber(Number(value) || 0)} UZS`;
