// The till's USD sale: so'm goods shown, priced and sold in dollars at the shop's rate, for
// one receipt. The cart keeps each line's so'm variant next to its dollar copy, so turning the
// mode off gives back the so'm prices, and a price typed by hand converts at the same rate.

const cents = (value) => Math.round(Number(value) * 100) / 100;

/** A so'm amount in dollars at `rate` (1 USD = rate UZS), to the cent. */
export function toUsd(value, rate) {
  const number = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(number) || !(rate > 0)) return value;
  return cents(number / rate);
}

/** A dollar amount in so'm at `rate`, to the whole so'm. */
export function toUzs(value, rate) {
  const number = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(number) || !(rate > 0)) return value;
  return Math.round(number * rate);
}

const PRICE_FIELDS = ['price_recommended', 'price_min', 'price_partner'];

/** The variant as the USD sale shows it: dollar prices, currency USD. Dollar goods stay as they are. */
export function usdVariant(variant, rate) {
  if (!variant || variant.usdSaleOf || variant.currency === 'USD') return variant;
  const copy = { ...variant, currency: 'USD', usdSaleOf: variant };
  for (const field of PRICE_FIELDS) {
    if (field in variant) copy[field] = toUsd(variant[field], rate);
  }
  if (variant.card && variant.card.price_transfer !== null && variant.card.price_transfer !== undefined && variant.card.price_transfer !== '') {
    copy.card = { ...variant.card, price_transfer: toUsd(variant.card.price_transfer, rate) };
  }
  return copy;
}

/** The so'm variant behind a USD sale's copy. */
export function soumVariant(variant) {
  return variant?.usdSaleOf || variant;
}

function convertDiscount(discount, convert) {
  if (!discount || discount.kind !== 'amount' || discount.value === '' || discount.value === null) return discount;
  return { ...discount, value: String(convert(discount.value)) };
}

/**
 * The cart moved into or out of the USD sale. `defaultPrice(variant)` is the till's price for a
 * variant in the current price mode (retail, Ulgurji 1 or 2, transfer). A line still at its default price
 * takes the other side's default; a price typed by hand converts at `rate`. Amount discounts
 * convert too; percent discounts stay.
 */
export function switchCart(cart, { on, rate, defaultPrice }) {
  return cart.map((item) => {
    if (on && item.variant.currency === 'USD') return item; // dollar goods are already dollars
    if (!on && !item.variant.usdSaleOf) return item;
    const nextVariant = on ? usdVariant(item.variant, rate) : soumVariant(item.variant);
    const convert = on ? (value) => toUsd(value, rate) : (value) => toUzs(value, rate);
    const atDefault = item.customPrice === undefined || item.customPrice === ''
      || Number(item.customPrice) === Number(defaultPrice(item.variant));
    return {
      ...item,
      variant: nextVariant,
      customPrice: atDefault ? defaultPrice(nextVariant) : convert(item.customPrice),
      discount: convertDiscount(item.discount, convert),
    };
  });
}

/** The receipt discount on the other side of the switch. */
export function switchReceiptDiscount(discount, { on, rate }) {
  return convertDiscount(discount, on ? (value) => toUsd(value, rate) : (value) => toUzs(value, rate));
}
