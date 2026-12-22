import { createPreviewCore } from './previewCore';
import { planCart, type DiscountRequest } from '../features/cart/discounts';
import { createPreviewB2B } from './previewB2B';
import { createPreviewCashbox } from './previewCashbox';
import { createPreviewPosSettings } from './previewPosSettings';
import { createPreviewDailySummary } from './previewDailySummary';
import { createPreviewPeriodReport } from './previewPeriodReport';
import { createPreviewStocktake } from './previewStocktake';
import { createPreviewStoreSettings } from './previewStoreSettings';
import { createPreviewSupport } from './previewSupport';
import { createPreviewNotifications, previewNotificationSettings } from './previewNotifications';
/** Explicit, development-only design data. Never a fallback for a failed API call. */
import { createPreviewCatalog, previewMinimum, type PreviewVariant } from './previewCatalog';
import { createPreviewCurrency } from './previewCurrency';
import { isDesignPreview } from '../api/environment';
export { isDesignPreview } from '../api/environment';
export const previewUser = {
  id: 900001, username: 'design-preview', first_name: 'Demo', last_name: '',
  phone_number: '', role: 'owner' as const, terms_accepted: true,
  tenants: [{ id: 900001, name: 'Demo do‘kon', is_owner: true, permissions: ['*'] }],
};
let nextCategoryId = 10;
const categories = [
  { id: 1, name: 'Oziq-ovqat', kod: '', parent: null as number | null, currency: 'UZS', is_active: true, min_quantity: null as string | null },
  // Never sold in the preview: its currency can be changed, unlike Oziq-ovqat's.
  { id: 2, name: 'Aksessuarlar', kod: '', parent: null as number | null, currency: 'UZS', is_active: true, min_quantity: '15' as string | null },
];
const products: PreviewVariant[] = [
  ['Sut 1 L', 12000, 2], ['Non', 4000, 3], ['Suv 1.5 L', 5000, 2],
  ['Shakar 1 kg', 16000, 1], ['Choy 100 g', 18000, 1], ["Yog' 1 L", 22000, 1],
  ['Guruch 1 kg', 15000, 2], ['Tuxum (10 dona)', 18000, 1], ['Tuz 1 kg', 3000, 1],
  ['Makaron 500 g', 8000, 1],
].map(([name, price, quantity], index) => ({
  is_active: true, sku: 'DEMO-' + (index + 1), id: index + 1, product: index + 1, category_id: 1, category_name: 'Oziq-ovqat', product_name: String(name), name: 'Standart',
  unit: 'dona', price_recommended: Number(price), price_min: 0, price_partner: Number(price), currency: 'UZS', image: null,
  barcode: '47800000000' + String(index + 1).padStart(2, '0'), stock_quantity: 50,
  quantity: Number(quantity),
}));
products.push(...([['Simsiz quloqchin', 185000, 12], ['Zaryadka kabeli Type-C', 35000, 20], ['Telefon g‘ilofi', 45000, 0]] as const).map(([name, price, stock], index) => ({
  is_active: true, sku: 'DEMO-' + (index + 11), id: index + 11, product: index + 11, category_id: 2, category_name: 'Aksessuarlar', product_name: name, name: 'Standart',
  unit: 'dona', price_recommended: price, price_min: 0, price_partner: price, currency: 'UZS' as const, image: null,
  barcode: '47800000000' + String(index + 11), stock_quantity: stock, quantity: 1,
})));
const supportRequest = createPreviewSupport();
const notificationRequest = createPreviewNotifications();
const storePreview = createPreviewStoreSettings(previewUser.tenants[0].id, previewUser.tenants[0].name, previewNotificationSettings);
const catalogRequest = createPreviewCatalog(products, categories);
const customers = [
  { id: 1, name: 'Ali Valiyev', phone_number: '', debt_amount: 230000, sales_count: 1 },
  { id: 2, name: 'Dilnoza Karimova', phone_number: '', debt_amount: 320000, sales_count: 1 },
  { id: 3, name: 'Aziz Rahimov', phone_number: '', debt_amount: 180000, sales_count: 1 },
  { id: 4, name: 'Malika Sobirova', phone_number: '', debt_amount: 130000, sales_count: 1 },
];
const sales = new Map<number, any>();
const intents = new Map<string, any>();
function makeSale(payload: any, id: number) {
  const items = (payload.items || products.filter(p => p.category_id === 1).map(p => ({ product_variant_id: p.id, quantity: p.quantity, unit_price: p.id === 1 ? 11500 : p.price_recommended }))).map((line: any, index: number) => {
    const product = products.find(p => p.id === Number(line.product_variant_id));
    const { discount: _asked, ...rest } = line;
    return { ...rest, id: id * 1000 + index + 1, product_variant: Number(line.product_variant_id), product_name: product?.product_name || 'Demo tovar', product_variant_name: product?.name || 'Standart', voided_quantity: '0.000', status: 'active', unit: product?.unit || 'dona', total_price: Number(line.quantity) * Number(line.unit_price) };
  });
  // Till discounts (F-03), counted as the server counts them and saved as it saves them.
  const asked = (payload.items || []) as { product_variant_id: number; discount?: DiscountRequest }[];
  const plan = planCart(items.map((line: any) => ({ key: line.product_variant, label: line.product_name, quantity: line.quantity, price: line.unit_price,
    discount: asked.find(row => Number(row.product_variant_id) === line.product_variant)?.discount ?? null })), payload.discount ?? null);
  if (plan.problem) throw Object.assign(Error(plan.problem.message), { status: 400 });
  const fixed = (value: number) => value.toFixed(2);
  let discount: Record<string, string | null> | null = null;
  if (plan.saved.amount > 0) {
    for (const line of items) {
      const money = plan.lines.get(line.product_variant)!, request = asked.find(row => Number(row.product_variant_id) === line.product_variant)?.discount;
      line.total_price = money.total;
      if (money.saved.amount > 0) line.discount = { kind: request?.kind ?? null, value: request ? fixed(Number(request.value)) : null, line: fixed(money.saved.line), receipt: fixed(money.saved.receipt), amount: fixed(money.saved.amount) };
    }
    discount = { kind: payload.discount?.kind ?? null, value: payload.discount ? fixed(Number(payload.discount.value)) : null, lines: fixed(plan.saved.lines), receipt: fixed(plan.saved.receipt), amount: fixed(plan.saved.amount), total_before: fixed(plan.totalBefore) };
  }
  // Discounted line totals have tiyin: take the exact BigInt total rather than a float sum.
  const total = discount ? plan.total : items.reduce((sum: number, line: any) => sum + line.total_price, 0);
  return { id, receipt_number: 'DEMO-' + id, receipt_snapshot: storePreview.receiptSnapshot(), currency: 'UZS', status: 'completed', b2b_target_tenant: null, items, total_amount: total, refunded_amount: '0.00', net_amount: total,
    counterparty: payload.counterparty_id || 1, counterparty_name: customers.find(row => row.id === payload.counterparty_id)?.name || (payload.items ? '' : 'Ali Valiyev'), payment_type: payload.payment_type || 'cash', created_at: new Date().toISOString(), discount, _preview: true };
}
sales.set(1043, makeSale({}, 1043));
const coreRequest = createPreviewCore({ user: previewUser, customers, sales, products, minimum: id => previewMinimum(categories, id) });
const b2bRequest = createPreviewB2B(previewUser.id, previewUser.tenants[0].id);
const cashboxRequest = createPreviewCashbox(previewUser.id, previewUser.tenants[0].id);
const stocktakeRequest = createPreviewStocktake(products, previewUser.id);
const posSettingsRequest = createPreviewPosSettings();
const dailySummaryRequest = createPreviewDailySummary();
const periodReportRequest = createPreviewPeriodReport();
const currencyRequest = createPreviewCurrency(categories, products, sales);

export async function previewRequest(endpoint: string, options: { method?: string; body?: any; headers?: HeadersInit }): Promise<any> {
  if (!isDesignPreview) throw Error('Design preview is disabled');
  const url = new URL(endpoint, 'http://design.invalid'), path = url.pathname;
  const method = (options.method || 'GET').toUpperCase();
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body || {};
  const stocktakeResult = stocktakeRequest(url, method, body);
  if (stocktakeResult.handled) return stocktakeResult.data;
  const posSettingsResult = posSettingsRequest(url, method, body);
  if (posSettingsResult.handled) return posSettingsResult.data;
  const dailySummaryResult = dailySummaryRequest(url, method);
  if (dailySummaryResult.handled) return dailySummaryResult.data;
  const periodReportResult = periodReportRequest(url, method);
  if (periodReportResult.handled) return periodReportResult.data;
  const cashboxResult = cashboxRequest(url, method, body);
  if (cashboxResult.handled) return cashboxResult.data;
  const storeResult = storePreview.request(url, method, body, options.headers);
  if (storeResult.handled) return storeResult.data;
  const b2bResult = b2bRequest(url, method, body);
  if (b2bResult.handled) return b2bResult.data;
  const coreResult = coreRequest(url, method, body);
  if (coreResult.handled) return coreResult.data;
  const notificationResult = notificationRequest(url, method, body);
  if (notificationResult.handled) return notificationResult.data;
  const supportResult = supportRequest(url, method, body, options.headers);
  if (supportResult.handled) return supportResult.data;
  const currencyResult = currencyRequest(url, method, body);
  if (currencyResult.handled) return currencyResult.data;
  const catalogResult = catalogRequest(url, method, body);
  if (catalogResult.handled) return catalogResult.data;
  if (method === 'GET') {
    if (path === '/auth/me/') return previewUser;
    if (path === '/tenants/my/') return previewUser.tenants;
    if (path === '/analytics/dashboard/') return { today_sales_sum: 2450000, sales_count: 24, debt_sum: 860000 };
    if (path === '/catalog/categories/') return { results: categories.filter(c => c.is_active && c.name.toLowerCase().includes((url.searchParams.get('search') || '').toLowerCase()) && (!url.searchParams.has('parent') || (url.searchParams.get('parent') === 'null' ? c.parent === null : c.parent === Number(url.searchParams.get('parent'))))) };
    const category = path.match(/^\/catalog\/categories\/(\d+)\/$/);
    if (category) { const found = categories.find(c => c.id === Number(category[1])); if (!found) throw Error('Kategoriya topilmadi.'); return { ...found }; }
    if (path === '/sales/counterparties/') return { results: customers };
    if (path === '/sales/') return { results: [...sales.values()] };
    const match = path.match(/^\/sales\/(\d+)\/$/);
    if (match && sales.has(Number(match[1]))) return sales.get(Number(match[1]));
  }
  const categoryMatch = path.match(/^\/catalog\/categories\/(\d+)\/$/);
  if ((method === 'POST' && path === '/catalog/categories/') || (method === 'PATCH' && categoryMatch)) {
    const existing = categoryMatch ? categories.find(c => c.id === Number(categoryMatch[1])) : null;
    if (categoryMatch && !existing) throw Error('Kategoriya topilmadi.');
    const parent = body.parent_id ? categories.find(c => c.id === body.parent_id && c.is_active) : null;
    if (body.parent_id && (!parent || parent.parent || parent.id === existing?.id || (existing && categories.some(c => c.parent === existing.id)))) throw Error('Kategoriya tuzilishi noto‘g‘ri.');
    if (!body.name?.trim()) throw Error('Kategoriya nomi kerak.');
    const saved = { id: existing?.id || nextCategoryId++, name: body.name.trim(), kod: '', parent: parent?.id || null, currency: parent?.currency || body.currency || 'UZS', is_active: true, min_quantity: body.min_quantity === undefined ? existing?.min_quantity ?? null : body.min_quantity };
    if (existing) Object.assign(existing, saved); else categories.push(saved);
    return { ...saved };
  }
  if (method === 'DELETE' && categoryMatch) {
    const index = categories.findIndex(c => c.id === Number(categoryMatch[1]));
    if (index < 0) throw Error('Kategoriya topilmadi.');
    if (categories.some(c => c.parent === categories[index].id && c.is_active) || products.some(p => p.category_id === categories[index].id)) throw Error('Kategoriyada faol mahsulot yoki ichki kategoriya mavjud.');
    categories.splice(index, 1); return null;
  }
  if (method === 'POST' && path === '/sales/') {
    if (!body.items?.length) throw Error('Savat bo‘sh');
    if (body.idempotency_key && intents.has(body.idempotency_key)) return [intents.get(body.idempotency_key)];
    let buyer = body.counterparty_id;
    if (body.new_customer) {
      // Saved with the sale, as the server does (platform v2.2.4).
      const { first_name, last_name = '', phone_number = '', phone_number_2 = '' } = body.new_customer;
      buyer = 1000 + customers.length;
      customers.push({ id: buyer, name: (first_name + ' ' + last_name).trim(), phone_number, phone_number_2, debt_amount: 0, sales_count: 1 } as typeof customers[number]);
    }
    const sale = makeSale({ ...body, counterparty_id: buyer }, 1044 + sales.size);
    sales.set(sale.id, sale);
    if (body.idempotency_key) intents.set(body.idempotency_key, sale);
    return [sale];
  }
  if (method === 'POST' && path === '/sales/counterparties/') {
    const customer = { id: Date.now(), ...body, debt_amount: 0, sales_count: 0 };
    customers.push(customer); return customer;
  }
  if (method === 'POST' && /^\/sales\/counterparties\/\d+\/payments\/$/.test(path)) return { id: Date.now(), ...body, _preview: true };
  if (method === 'POST' && path === '/auth/password-reset/request/') {
    // Like the server since v1.17.1: one answer for every login, with no hint of the mailbox.
    return { detail: 'Agar bu login bo‘yicha hisobga email biriktirilgan bo‘lsa, parolni tiklash havolasi o‘sha pochtaga yuborildi. Xat kelmasa, “Spam” papkasini tekshiring.', has_email: null, email_hint: null };
  }
  if (method === 'POST' && path === '/auth/password-reset/confirm/') {
    return { detail: 'Parol muvaffaqiyatli yangilandi.', username: body.username || 'preview' };
  }
  if (method === 'POST' && path === '/auth/password-reset/change-with-old/') {
    return { detail: 'Parol muvaffaqiyatli almashtirildi.' };
  }
  throw Error('Bu amal dizayn preview rejimida ulanmagan; haqiqiy serverga yuborilmadi.');
}
