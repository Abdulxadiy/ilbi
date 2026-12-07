// Bundles (F-12): reading what the server sends about a bundle, and checking a recipe form
// before it is sent. Pure helpers, so the page and the tests agree on every rule.

const thousandths = value => Math.round(Number(value || 0) * 1000);
const tiyin = value => Math.round(Number(value || 0) * 100);

export const MAX_LINES = 50;
export const MAX_QUANTITY = 100000;

/** "1 234,5" → "1234.5"; anything that is not a plain non-negative number → "". */
export function quantityInput(text) {
  const value = String(text ?? '').replace(/\s+/g, '').replace(',', '.');
  return /^\d*\.?\d*$/.test(value) ? value : '';
}

/** A row of the recipe form from one the server sent. */
export function formLine(component) {
  return {
    key: `line-${component.variant}`,
    variantId: component.variant,
    name: component.name,
    unit: component.unit || 'dona',
    sku: component.sku || '',
    quantity: String(Number(component.quantity)),
    stock: component.stock ?? null,
    cost: component.cost_price ?? null,
  };
}

export function formFrom(row) {
  return {
    note: row?.note || '',
    isActive: row?.is_active !== false,
    lines: (row?.components || []).map(formLine),
  };
}

/** A row for a product just picked in the search box. */
export function formLineFromVariant(variant) {
  return {
    key: `line-${variant.id}`,
    variantId: variant.id,
    name: `${variant.product_name || variant.productName || ''}${variant.name && variant.name !== 'Standart' ? ` (${variant.name})` : ''}`.trim(),
    unit: variant.unit || 'dona',
    sku: variant.sku || '',
    quantity: '1',
    stock: variant.stock_quantity ?? null,
    cost: variant.last_cost_price ?? null,
  };
}

/**
 * The recipe form, checked the way the server checks it, and the body to send.
 * `bundleId` is the bundle's own product: it may not be in its own recipe.
 */
export function recipeFormCheck(form, { bundleId = null } = {}) {
  const lines = form.lines || [];
  if (!lines.length) return { error: 'To‘plam tarkibida kamida bitta tovar bo‘lishi kerak.' };
  if (lines.length > MAX_LINES) return { error: `To‘plam tarkibi ${MAX_LINES} qatordan oshmasin.` };
  const seen = new Set();
  for (const [index, line] of lines.entries()) {
    const label = `${index + 1}-qator`;
    if (seen.has(line.variantId)) return { error: `${label}: bu tovar tarkibda allaqachon bor. Miqdorini birlashtiring.` };
    seen.add(line.variantId);
    if (bundleId != null && Number(line.variantId) === Number(bundleId)) {
      return { error: 'To‘plam o‘z tarkibiga kira olmaydi.' };
    }
    const quantity = Number(line.quantity);
    if (!line.quantity || !(quantity > 0)) return { error: `${label}: miqdor 0 dan katta bo‘lsin.` };
    if (quantity > MAX_QUANTITY) return { error: `${label}: miqdor juda katta.` };
    if ((line.unit || 'dona') === 'dona' && thousandths(line.quantity) % 1000 !== 0) {
      return { error: `${label}: «${line.name}» dona tovar, miqdori butun son bo‘lsin.` };
    }
  }
  return {
    payload: {
      note: form.note || '',
      is_active: form.isActive !== false,
      lines: lines.map(line => ({ product_variant: line.variantId, quantity: line.quantity })),
    },
  };
}

/** What one bundle costs to make, in tiyin, or null when a component's cost is unknown. */
export function recipeCost(lines) {
  let total = 0;
  for (const line of lines || []) {
    if (line.cost == null || line.cost === '') return null;
    total += Math.round((thousandths(line.quantity) * tiyin(line.cost)) / 1000);
  }
  return total;
}

/** How many whole bundles the stock on these rows covers (0 when any component is short). */
export function buildableFromLines(lines) {
  if (!lines?.length) return 0;
  let least = null;
  for (const line of lines) {
    const held = thousandths(line.stock);
    const need = thousandths(line.quantity);
    const count = need > 0 ? Math.floor(held / need) : 0;
    least = least == null ? count : Math.min(least, count);
  }
  return Math.max(0, least ?? 0);
}

/** The sentence under a bundle's name: what it is made of. */
export function recipeText(row) {
  const parts = (row?.components || []).map(line => `${Number(line.quantity)} ${line.unit} ${line.name}`);
  if (!parts.length) return 'Tarkibi kiritilmagan';
  return parts.join(' + ');
}
