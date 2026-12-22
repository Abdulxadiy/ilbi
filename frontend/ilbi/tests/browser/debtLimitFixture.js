// Synthetic credit-limit API for tests/debtLimit.browser.mjs (F-30). Installed after
// installAuthFixture: it answers its own routes and hands the rest on. Like the server, it
// refuses a credit sale that takes the customer past their limit, unless the request carries
// allow_over_limit from a user who may confirm it; the flag is not part of the cart, so the
// same key serves both attempts. A sale may also save a new customer (tests/saveCustomer.browser.mjs):
// a number the base has puts the receipt on its customer, except on credit. No real API is ever called.
export function installDebtLimitFixture() {
  const role = sessionStorage.getItem('debtLimitQA.role') || 'owner';
  if (role !== 'owner') {
    // "cashier" sells but may not confirm past a limit; "collector" takes debt payments.
    const permissions = role === 'cashier'
      ? ['sales.add_sale', 'sales.view_sale', 'catalog.view_product', 'catalog.view_category', 'cashbox.manage_shift']
      : ['sales.record_debt_payment', 'sales.view_sale'];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', first_name: 'Kassir', last_name: 'Nasiya', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const canManage = role === 'owner';
  const customers = [
    { id: 11, name: 'Aziz aka', phone_number: '+998901112233', debt_balance_uzs: '60000.00', debt_limit_uzs: '100000.00' },
    { id: 12, name: 'Bekzod', phone_number: '+998902223344', debt_balance_uzs: '0.00', debt_limit_uzs: null },
    { id: 13, name: 'Dilnoza opa', phone_number: '+998903334455', debt_balance_uzs: '-30000.00', debt_limit_uzs: '0.00' },
  ].map(row => ({
    target_tenant: null, target_tenant_name: null, debt_balance_usd: '0.00', debt_due_date: null, note: '',
    is_active: true, created_at: '2026-11-01T06:00:00Z', last_payment: null, ...row,
  }));
  const limits = new Map([[11, { at: '2026-12-01T05:00:00Z', by: 'Sessiya Sinov' }], [13, { at: '2026-12-02T05:00:00Z', by: 'Sessiya Sinov' }]]);
  const qa = window.debtLimitQA = { requests: [], sales: [], customers, role };
  const money = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  const state = customer => {
    const limit = customer.debt_limit_uzs, meta = limits.get(customer.id);
    return {
      counterparty_id: customer.id, counterparty_name: customer.name,
      limit_uzs: limit, debt_uzs: customer.debt_balance_uzs,
      available_uzs: limit === null ? null : money(Math.max(Number(limit) - Number(customer.debt_balance_uzs), 0)),
      updated_at: limit === null ? null : meta?.at ?? null, updated_by_name: limit === null ? null : meta?.by ?? null,
      can_manage: canManage,
    };
  };
  let nextSale = 501;
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    const ours = path.startsWith('/api/v1/sales/');
    if (!ours) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const page = Number(url.searchParams.get('page')) || 1, size = Number(url.searchParams.get('page_size')) || 20;
    const paged = (rows, extra = {}) => json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size), ...extra });
    const customer = id => customers.find(row => row.id === Number(id));
    let match;
    if (path === '/api/v1/sales/counterparties/' && method === 'GET') {
      const search = (url.searchParams.get('search') || '').toLowerCase();
      const rows = customers.filter(row => !search || row.name.toLowerCase().includes(search) || row.phone_number.includes(search) || (row.phone_number_2 || '').includes(search));
      return paged(rows, {
        summary: {
          total_count: rows.length, debtors_count: 1, credit_count: 1, settled_count: 1,
          total_debt_uzs: '60000.00', total_debt_usd: '0.00', total_credit_uzs: '30000.00', total_credit_usd: '0.00',
          business_date: '2026-12-06', debt_due_filter_version: 1, due_soon_days: 3, applied_due_status: '',
        },
      });
    }
    if ((match = path.match(/^\/api\/v1\/sales\/counterparties\/(\d+)\/$/))) return json(customer(match[1]));
    if (/^\/api\/v1\/sales\/counterparties\/\d+\/(sales|payments)\/$/.test(path)) return paged([]);
    if ((match = path.match(/^\/api\/v1\/sales\/debt-limits\/(\d+)\/$/))) {
      const row = customer(match[1]);
      if (method === 'GET') return json(state(row));
      if (!canManage) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
      if (method === 'DELETE') { row.debt_limit_uzs = null; return json(state(row)); }
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(String(body?.limit_uzs ?? ''))) return json({ limit_uzs: ['To‘g‘ri summa kiriting.'] }, 400);
      row.debt_limit_uzs = money(body.limit_uzs);
      limits.set(row.id, { at: '2026-12-06T07:15:00Z', by: 'Sessiya Sinov' });
      return json(state(row));
    }
    if (path === '/api/v1/sales/' && method === 'POST') {
      const total = body.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0);
      let buyer = customer(body.counterparty_id);
      const known = qa.sales.find(sale => sale.idempotency_key === body.idempotency_key);
      if (known) return json([known], 201);
      if (body.new_customer) {
        const { first_name, last_name = '', phone_number = '', phone_number_2 = '' } = body.new_customer;
        buyer = phone_number && customers.find(row => row.phone_number === phone_number);
        if (buyer && body.payment_type === 'debt') return json({ detail: `${phone_number} raqami bazadagi «${buyer.name}» mijozga tegishli. Uni mijozlar ro‘yxatidan tanlang.` }, 400);
        if (!buyer) customers.push(buyer = { ...customers[1], id: 20 + customers.length, name: `${first_name} ${last_name}`.trim(), phone_number, phone_number_2 });
      }
      if (body.payment_type === 'debt' && buyer?.debt_limit_uzs !== null && buyer) {
        const limit = Number(buyer.debt_limit_uzs), debt = Number(buyer.debt_balance_uzs), after = debt + total;
        if (after > limit && !(body.allow_over_limit && canManage)) {
          const left = Math.max(limit - debt, 0);
          return json({
            detail: `${buyer.name} uchun nasiya limiti ${limit} UZS. Hozirgi qarz ${debt} UZS, bu savdo bilan ${after} UZS bo‘ladi` + (left > 0 ? ` (yana ${left} UZS nasiya berish mumkin).` : '.'),
            code: 'debt_limit_exceeded',
            debt_limit: {
              limit_uzs: money(limit), debt_uzs: money(debt), available_uzs: money(left),
              sale_uzs: money(total), debt_after_uzs: money(after), can_override: canManage,
            },
          }, 400);
        }
      }
      if (body.payment_type === 'debt' && buyer) buyer.debt_balance_uzs = money(Number(buyer.debt_balance_uzs) + total);
      const sale = {
        id: nextSale, receipt_number: `REC-${nextSale++}`, public_token: 'Q'.repeat(43), created_at: '2026-12-06T07:20:00Z',
        counterparty: buyer?.id ?? null, counterparty_name: buyer?.name ?? null, currency: 'UZS', payment_type: body.payment_type,
        status: 'completed', total_amount: money(total), net_amount: money(total), subtotal_amount: money(total), tax_amount: '0.00',
        sold_by_name: 'Sessiya Sinov', idempotency_key: body.idempotency_key,
        receipt_snapshot: {
          version: 1, document_parties: { version: 1, cashier_name: 'Sessiya Sinov', customer_name: buyer?.name ?? '', customer_phone: buyer?.phone_number ?? '', recipient_store_name: null },
          store_name: 'Birinchi do‘kon', seller_name: 'Sinov MChJ', seller_tax_identifier: '123456789', tax_regime: 'aos',
          is_vat_payer: false, vat_rate: '0', price_includes_vat: true, receipt_show_cashier: true, receipt_show_customer: true,
        },
        items: body.items.map((item, index) => ({
          id: index + 1, product_name: 'Qoralama mahsuloti', product_variant_name: 'Standart', unit: 'dona', quantity: String(item.quantity),
          unit_price: money(item.unit_price), total_price: money(Number(item.quantity) * Number(item.unit_price)), voided_quantity: '0', tax_amount: '0.00',
        })),
      };
      qa.sales.push(sale);
      return json([sale], 201);
    }
    return previous(input, options);
  };
}
