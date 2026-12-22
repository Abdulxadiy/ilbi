import { showQuantity } from '../../domain/quantity';

/** A stock figure with the limit the server sends beside it (`min_quantity`, platform v2.2.5). */
type Limited = { min_quantity?: string | number | null };

/**
 * A product is running low once its stock reaches its limit: its own minimum, else its category's.
 * No limit, no warning. It is only a warning: the product sells until nothing is left.
 */
export function isLowStock(item: Limited, quantity: string | number): boolean {
  if (item.min_quantity == null || item.min_quantity === '') return false;
  return Number(quantity) > 0 && Number(quantity) <= Number(item.min_quantity);
}

/** The words beside a low product's quantity; "Qolmagan" stays the caller's own. */
export const lowStockText = (item: Limited) => `Kam qoldi (chegara: ${showQuantity(item.min_quantity)})`;
