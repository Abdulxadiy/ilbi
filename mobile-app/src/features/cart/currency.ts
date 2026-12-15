import type { CartItem } from './CartContext';

/** A cart is sold in one currency: dollar goods (a USD category) make a dollar receipt. */
export type CartCurrency = 'UZS' | 'USD';

export function cartCurrency(items: Pick<CartItem, 'currency'>[]): CartCurrency {
  return items.some(item => item.currency === 'USD') ? 'USD' : 'UZS';
}

/** "so'm" or "$", after an amount (the till's totals). */
export function currencySign(currency: CartCurrency): string {
  return currency === 'USD' ? '$' : "so'm";
}

/** "so‘m" or "$", inside a sentence. */
export function currencyWord(currency: CartCurrency): string {
  return currency === 'USD' ? '$' : 'so‘m';
}

/** Why an item cannot join this cart, or null when it can. */
export function mixedCurrencyProblem(items: Pick<CartItem, 'currency'>[], next: CartCurrency | undefined): string | null {
  if (!items.length || cartCurrency(items) === (next || 'UZS')) return null;
  return next === 'USD'
    ? 'Dollar tovar alohida chekda sotiladi: avval savatdagi so‘m tovarlarini sotib oling.'
    : 'Savatda dollar tovarlar bor: so‘m tovarini keyingi chekda soting.';
}
