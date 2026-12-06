// Synthetic till API for tests/cartAlert.browser.mjs (F-16). Installed after installAuthFixture:
// it answers its own routes and hands the rest on. Like the server, it records a cart report
// once per key. What it received is kept in sessionStorage, so a reload keeps it; a test may
// ask it to fail the next N reports with 503. No real API is ever called.
export function installCartAlertFixture() {
  const stored = (key, fallback) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
  const keep = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
  const qa = window.cartAlertQA = {
    requests: [],
    get alerts() { return stored('cartAlertQA.alerts', []); },
    get settings() { return stored('cartAlertQA.settings', null); },
    get tenantPatches() { return stored('cartAlertQA.tenantPatches', []); },
    sales: [],
  };
  const settings = () => stored('cartAlertQA.settings', { cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: true });
  const tenant = () => ({
    id: 7, name: 'Birinchi do‘kon', description: '', address: '', usd_rate: '12800', manual_usd_rate: '12800',
    telegram_group_id: '-1001234567890', daily_report_target: 'personal', shift_report_target: 'both', low_stock_report_target: 'group',
    notify_on_sale: false, notify_on_debt: true, notify_web_reports: true, notify_web_low_stock: true,
    daily_report_time: '22:00:00', low_stock_report_time: '09:00:00', low_stock_frequency: 'daily', low_stock_weekday: 1, low_stock_day_of_month: 1,
    receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' },
    settings_revision: 'r1',
    ...Object.assign({}, ...stored('cartAlertQA.tenantPatches', [])),
  });
  const variants = [
    { id: 51, product: 51, product_name: 'Qoralama mahsuloti', name: 'Standart', price_recommended: '10000', price_min: '9000', barcode: '00051' },
    { id: 52, product: 52, product_name: 'Choy 100 g', name: 'Standart', price_recommended: '18000', price_min: '17000', barcode: '00052' },
  ].map(row => ({ stock_quantity: '100', cost_price: '5000', currency: 'UZS', unit: 'dona', category: 1, expired_batches: [], ...row }));
  const money = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  let nextSale = 701;
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const mine = path === '/api/v1/catalog/variants/' || path === '/api/v1/tenants/current/' || path.startsWith('/api/v1/sales/');
    if (!mine) return previous(input, options);
    qa.requests.push({ method, path, query: url.search, body });
    if (path === '/api/v1/catalog/variants/') {
      const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean).map(Number);
      const search = (url.searchParams.get('search') || url.searchParams.get('lookup') || '').toLowerCase();
      const rows = variants.filter(row => (!ids.length || ids.includes(row.id)) && (!search || row.product_name.toLowerCase().includes(search) || row.barcode === search));
      return json(ids.length ? rows : { count: rows.length, next: null, previous: null, results: rows });
    }
    if (path === '/api/v1/tenants/current/') {
      if (method === 'PATCH') keep('cartAlertQA.tenantPatches', [...qa.tenantPatches, body]);
      return json(tenant());
    }
    if (path === '/api/v1/sales/pos-settings/') {
      if (method === 'PATCH') {
        if (!['none', 'personal', 'group', 'both'].includes(body?.cart_alert_target)) return json({ cart_alert_target: ['Noto‘g‘ri tanlov.'] }, 400);
        keep('cartAlertQA.settings', { ...settings(), cart_alert_target: body.cart_alert_target });
      }
      return json(settings());
    }
    if (path === '/api/v1/sales/cart-alerts/' && method === 'POST') {
      const failures = Number(sessionStorage.getItem('cartAlertQA.fail') || 0);
      if (failures > 0) {
        sessionStorage.setItem('cartAlertQA.fail', String(failures - 1));
        return json({ detail: 'Server vaqtincha band.' }, 503);
      }
      const known = qa.alerts.find(row => row.client_key === body.client_key);
      const total = body.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0);
      if (!known) keep('cartAlertQA.alerts', [...qa.alerts, body]);
      return json({ id: body.client_key, created: !known, total_uzs: money(total), telegram: settings().cart_alert_target }, known ? 200 : 201);
    }
    if (path === '/api/v1/sales/' && method === 'POST') {
      const total = body.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0);
      const sale = {
        id: nextSale, receipt_number: `REC-${nextSale++}`, public_token: 'Q'.repeat(43), created_at: '2026-12-06T07:20:00Z',
        counterparty: null, counterparty_name: null, currency: 'UZS', payment_type: body.payment_type,
        status: 'completed', total_amount: money(total), net_amount: money(total), subtotal_amount: money(total), tax_amount: '0.00',
        sold_by_name: 'Sessiya Sinov', idempotency_key: body.idempotency_key,
        receipt_snapshot: {
          version: 1, document_parties: { version: 1, cashier_name: 'Sessiya Sinov', customer_name: '', customer_phone: '', recipient_store_name: null },
          store_name: 'Birinchi do‘kon', seller_name: 'Sinov MChJ', seller_tax_identifier: '123456789', tax_regime: 'aos',
          is_vat_payer: false, vat_rate: '0', price_includes_vat: true, receipt_show_cashier: true, receipt_show_customer: true,
        },
        items: body.items.map((item, index) => ({
          id: index + 1, product_name: variants.find(row => row.id === item.product_variant_id)?.product_name || 'Tovar', product_variant_name: 'Standart',
          unit: 'dona', quantity: String(item.quantity), unit_price: money(item.unit_price),
          total_price: money(Number(item.quantity) * Number(item.unit_price)), voided_quantity: '0', tax_amount: '0.00',
        })),
      };
      qa.sales.push(sale);
      return json([sale], 201);
    }
    return previous(input, options);
  };
}
