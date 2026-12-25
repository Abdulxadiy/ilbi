import { RETAIL, lowPrice, parseVariant, priceFor, priceLabel, scaleQuantityOf as scaleQuantityOfTyped, variantPrices, variantToCart } from '../src/features/catalog/model';
const serialized = { id: 9, product: 41, product_name: 'Rice', name: '1kg', unit: 'kg', price_recommended: '11.50', price_min: '10.00', price_partner: '11.00', stock_quantity: '2.750', barcode: '478001', currency: 'UZS', image: 'https://example.test/rice.jpg' };
describe('Real ProductVariantOutputSerializer contract', () => {
  test('maps product (not a fabricated product_id) into the durable cart', () => {
    expect(variantToCart(parseVariant(serialized))).toMatchObject({ variantId: 9, productId: 41, defaultPrice: 11.5, partnerPrice: 11, currency: 'UZS', imageUrl: serialized.image });
  });
  test('rejects a missing parent instead of saving a corrupt draft', () => {
    expect(() => parseVariant({ ...serialized, product: undefined, product_id: 41 })).toThrow();
  });
  test('rejects invalid server prices and unsupported currencies', () => {
    expect(() => parseVariant({ ...serialized, price_min: 'NaN' })).toThrow();
    expect(() => parseVariant({ ...serialized, currency: 'EUR' })).toThrow();
  });
  test('a sale never falls back to Ulgurji 2 (price_min) when the sale price is missing', () => {
    expect(() => variantToCart({ ...serialized, currency: 'UZS', price_recommended: '0.00' })).toThrow('sotuv narxini');
  });
  test('an older server or a hidden Ulgurji 2 without price_min still parses', () => {
    const { price_min: _hidden, ...rest } = serialized;
    expect(variantToCart({ ...rest, currency: 'UZS' } as never).wholesale2Price).toBe(0);
  });
});

test('the Ombor boxes pick Ulgurji 1, then Ulgurji 2 where the goods have one', () => {
  const rice = { ...serialized, currency: 'UZS' as const, price_recommended: '12.00', price_partner: '11.00', price_min: '10.00' };
  const prices = variantPrices(rice);
  expect(priceFor(prices, RETAIL)).toBe(12);
  expect(priceFor(prices, { partner: true, wholesale2: false })).toBe(11);
  expect(priceFor(prices, { partner: true, wholesale2: true })).toBe(10);
  expect(priceLabel(prices, { partner: true, wholesale2: true })).toBe('Ulgurji 2');
  // Without an Ulgurji 2 (or hidden as "0.00"), the second box keeps Ulgurji 1.
  const plain = variantPrices({ ...rice, price_min: '0.00' });
  expect(priceFor(plain, { partner: true, wholesale2: true })).toBe(11);
  expect(priceLabel(plain, { partner: true, wholesale2: true })).toBe('Ulgurji 1');
  expect(variantToCart(rice, { partner: true, wholesale2: true })).toMatchObject({ defaultPrice: 12, partnerPrice: 11, wholesale2Price: 10 });
});

test('a partner-only price can be added in wholesale mode and remains rejected in retail mode', () => {
  const value = { ...serialized, currency: 'UZS' as const, price_recommended: '0.00', price_min: '0.00', price_partner: '8.50' };
  expect(variantToCart(value, true).partnerPrice).toBe(8.5);
  expect(() => variantToCart(value)).toThrow();
});

test('a scale code carries the weight into the cart; anything odd counts as one piece', () => {
  // Odd values on purpose: the server's answer is not trusted.
  const scaleQuantityOf = scaleQuantityOfTyped as (value: unknown) => number | null;
  expect(scaleQuantityOf({ ...serialized, currency: 'UZS', scale_quantity: '1.250' })).toBe(1.25);
  for (const odd of [undefined, null, '', '0.000', '-1', '1.2345', 'abc', 2]) expect(scaleQuantityOf({ ...serialized, currency: 'UZS', scale_quantity: odd })).toBeNull();
});

test('a price below the shop’s own is named, never refused', () => {
  const prices = { defaultPrice: 10000, partnerPrice: 8000, wholesale2Price: 7000 };
  expect(lowPrice(10000, prices, RETAIL)).toBeNull();
  expect(lowPrice(9000, prices, RETAIL)).toEqual({ name: 'Sotuv narxi', price: 10000 });
  expect(lowPrice(7999, prices, RETAIL)).toEqual({ name: 'Ulgurji 1', price: 8000 });
  expect(lowPrice(7000, prices, { partner: true, wholesale2: true })).toBeNull();
  expect(lowPrice(6999, prices, { partner: true, wholesale2: true })).toEqual({ name: 'Ulgurji 2', price: 7000 });
  expect(lowPrice(1, { defaultPrice: 10000, partnerPrice: 0 }, RETAIL)).toEqual({ name: 'Sotuv narxi', price: 10000 });
  expect(lowPrice(0, prices, RETAIL)).toBeNull();
});
