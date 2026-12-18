// Synthetic API for tests/branchMessages.browser.mjs. Installed after installAuthFixture: it
// answers the till's and the shop settings' routes and hands the rest on. What it received is
// kept in sessionStorage, so a reload keeps it. No real API is ever called.
export function installBranchMessageFixture() {
  const stored = (key, fallback) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
  const keep = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
  const qa = window.branchQA = {
    requests: [],
    get tenantPatches() { return stored('branchQA.tenantPatches', []); },
    get targets() { return stored('branchQA.targets', { sale_message_target: 'both', debt_message_target: 'both' }); },
  };
  const tenant = () => ({
    id: 7, name: 'Birinchi do‘kon', description: '', address: '', usd_rate: '12800', manual_usd_rate: '12800',
    telegram_group_id: '-1001234567890', daily_report_target: 'both', shift_report_target: 'both', low_stock_report_target: 'group',
    notify_on_sale: true, notify_on_debt: false, notify_web_reports: true, notify_web_low_stock: true,
    daily_report_time: '22:00:00', low_stock_report_time: '09:00:00', low_stock_frequency: 'daily', low_stock_weekday: 1, low_stock_day_of_month: 1,
    receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' },
    ...Object.assign({}, ...stored('branchQA.tenantPatches', [])),
    settings_revision: `r${stored('branchQA.tenantPatches', []).length + 1}`,
  });
  const posSettings = () => {
    const shop = tenant();
    return {
      ...qa.targets,
      notify_on_sale: shop.notify_on_sale, notify_on_debt: shop.notify_on_debt,
      telegram_group_shared_with: shop.telegram_group_id === '-1001234567890' ? ['Ikkinchi do‘kon'] : [],
      cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: Boolean(shop.telegram_group_id),
      max_discount_percent: '10.00', can_give_discount: true, discount_limit_percent: null, promotions_running: 0,
      can_use_bonus: false, can_sell_in_usd: false, bonus_rules_running: 0, bonus_max_spend_percent: '100.00',
    };
  };
  const variants = [
    { id: 51, product: 51, product_name: 'Qoralama mahsuloti', name: 'Standart', price_recommended: '10000', price_min: '9000', barcode: '00051' },
    { id: 52, product: 52, product_name: 'Choy 100 g', name: 'Standart', price_recommended: '18000', price_min: '17000', barcode: '00052' },
  ].map(row => ({ stock_quantity: '100', cost_price: '5000', currency: 'UZS', unit: 'dona', category: 1, expired_batches: [], ...row }));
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
      if (method === 'PATCH') keep('branchQA.tenantPatches', [...qa.tenantPatches, body]);
      return json(tenant());
    }
    if (path === '/api/v1/sales/pos-settings/') {
      if (method === 'PATCH') {
        const allowed = ['both', 'group', 'personal'];
        const wrong = Object.entries(body || {}).find(([key, value]) => !['sale_message_target', 'debt_message_target'].includes(key) || !allowed.includes(value));
        if (!body || !Object.keys(body).length || wrong) return json({ detail: 'Noto‘g‘ri tanlov.' }, 400);
        keep('branchQA.targets', { ...qa.targets, ...body });
      }
      return json(posSettings());
    }
    if (path === '/api/v1/sales/cart-alerts/') return json({ detail: 'Not found.' }, 404);
    return previous(input, options);
  };
}
