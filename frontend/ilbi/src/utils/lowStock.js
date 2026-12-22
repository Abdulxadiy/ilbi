/**
 * A product is running low once its stock reaches the limit the server sends with it
 * (`min_quantity`: the product's own minimum, else its category's). No limit, no warning.
 * It is only a warning: the product sells until nothing is left.
 */
export function isLowStock(item, quantity = item?.stock_quantity ?? item?.quantity) {
  const limit = item?.min_quantity;
  if (limit === null || limit === undefined || limit === '') return false;
  return Number(quantity ?? 0) <= Number(limit);
}

/** What the category form sends: a number, or null when the field is left empty (no limit). */
export function minimumPayload(value) {
  const text = String(value ?? '').trim().replace(',', '.');
  return text === '' ? null : text;
}

/** The limit a subcategory gets from its parent while its own field is empty, or null. */
export function inheritedMinimum(categories, parentId) {
  if (!parentId) return null;
  return (categories || []).find((category) => String(category.id) === String(parentId))?.min_quantity ?? null;
}
