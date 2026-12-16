import type { PreviewVariant } from './previewCatalog';

type Category = { id: number; name: string; parent: number | null; currency: string; is_active: boolean };
type Sale = { items: { product_variant: number }[] };

/**
 * Design-only copy of the server's category currency change (GET preview, POST convert): same
 * fields, same refusals for a sub-category, the same currency or goods that were already sold.
 */
export function createPreviewCurrency(categories: Category[], variants: PreviewVariant[], sales: Map<number, Sale>) {
  const cents = (value: number) => (Math.round(value * 100) / 100).toFixed(2);
  const plan = (id: number, currency: string, rawRate: unknown) => {
    const category = categories.find(row => row.id === id && row.is_active);
    if (!category) throw Error('Kategoriya topilmadi.');
    if (category.parent !== null) throw Error('Valyuta asosiy kategoriyada almashtiriladi; ichki kategoriyalar u bilan birga o‘tadi.');
    if (currency !== 'UZS' && currency !== 'USD') throw Error('Valyuta UZS yoki USD bo‘lishi kerak.');
    if (currency === category.currency) throw Error(`Kategoriya allaqachon ${currency}da.`);
    const rate = Number(String(rawRate ?? '').replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(rate) || rate <= 0 || rate > 10000000) throw Error('Kurs 0 dan katta va 10 000 000 dan oshmasligi kerak.');
    const family = new Set([id, ...categories.filter(row => row.parent === id).map(row => row.id)]);
    const goods = variants.filter(row => family.has(row.category_id)).sort((a, b) => a.product_name.localeCompare(b.product_name));
    const convert = (amount: number) => category.currency === 'USD' ? amount * rate : amount / rate;
    const sold = new Set([...sales.values()].flatMap(sale => sale.items.map(line => line.product_variant)));
    const blocked = goods.filter(row => sold.has(row.id));
    const value = goods.reduce((sum, row) => sum + Number(row.price_partner) * Math.max(0, Number(row.stock_quantity)), 0);
    return { category, rate, goods, convert, result: {
      category: id, from: category.currency, to: currency, rate: String(rate), variants: goods.length,
      in_stock: goods.filter(row => Number(row.stock_quantity) > 0).length,
      stock_value: cents(value), stock_value_after: cents(convert(value)),
      examples: goods.slice(0, 5).map(row => ({ name: row.product_name, price: cents(Number(row.price_recommended)), price_after: cents(convert(Number(row.price_recommended))) })),
      blockers: blocked.length ? [{ reason: 'sotilgan (chek yoki B2B)', count: blocked.length, examples: blocked.slice(0, 5).map(row => row.product_name) }] : [],
    } };
  };
  return (url: URL, method: string, body: any): { handled: boolean; data?: unknown } => {
    const match = url.pathname.match(/^\/catalog\/currency-conversion\/(\d+)\/$/);
    if (!match) return { handled: false };
    if (method === 'GET') return { handled: true, data: plan(Number(match[1]), url.searchParams.get('currency') || '', url.searchParams.get('rate')).result };
    if (method !== 'POST') return { handled: false };
    const { category, goods, convert, result } = plan(Number(match[1]), body.currency, body.rate);
    if (result.blockers.length) throw Error(`Bu tovarlarning puli boshqa yozuvlarga bog‘langan (${result.blockers.map(row => `${row.count} ta ${row.reason}`).join('; ')}). Valyutani almashtirib bo‘lmaydi.`);
    if (body.expected_variants != null && Number(body.expected_variants) !== goods.length) throw Error('Kategoriyadagi tovarlar soni o‘zgardi. Qaytadan hisoblab ko‘ring.');
    for (const row of categories) if (row.id === category.id || row.parent === category.id) row.currency = result.to;
    for (const row of goods) Object.assign(row, {
      currency: result.to,
      price_recommended: Number(cents(convert(Number(row.price_recommended)))),
      price_min: Number(cents(convert(Number(row.price_min)))),
      price_partner: Number(cents(convert(Number(row.price_partner)))),
    });
    const { blockers: _none, ...done } = result;
    return { handled: true, data: done };
  };
}
