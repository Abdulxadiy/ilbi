// Synthetic till API for tests/discount.browser.mjs (F-03). Installed after installAuthFixture:
// it answers its own routes and hands the rest on. Like the server, it takes a line discount off
// quantity × price, shares a receipt discount out by the lines' remaining sums (largest remainder
// gets the extra tiyin, ties to the smaller variant id), refuses a discount from someone without
// the permission or past the shop's limit, and keeps the discount on the sale and its lines.
// Sales and settings live in sessionStorage, so a new page keeps them. sessionStorage also
// chooses the role: "owner" (no limit), "senior" (may give discounts, limit applies) or
// "cashier" (may not). No real API is ever called.
export function installDiscountFixture() {
  const role = sessionStorage.getItem('discountQA.role') || 'owner';
  if (role !== 'owner') {
    const permissions = ['sales.add_sale', 'sales.view_sale', 'sales.void_sale', 'catalog.view_product', 'catalog.view_category', 'cashbox.manage_shift',
      ...(role === 'senior' ? ['sales.give_discount'] : [])];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', first_name: 'Kassir', last_name: role === 'senior' ? 'Katta' : 'Oddiy', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const stored = (key, fallback) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
  const keep = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
  const qa = window.discountQA = {
    role,
    requests: [],
    get sales() { return stored('discountQA.sales', []); },
    get limit() { return stored('discountQA.limit', '10.00'); },
  };
  const variants = [
    { id: 61, product: 61, product_name: 'Olma 1 kg', name: 'Standart', price_recommended: '10000', price_min: '9000', barcode: '00061' },
    { id: 62, product: 62, product_name: 'Asal 0.5 kg', name: 'Standart', price_recommended: '25000', price_min: '24000', barcode: '00062' },
    // A dollar category's goods, for the tests that ask for them (sessionStorage discountQA.dollarGoods).
    ...(sessionStorage.getItem('discountQA.dollarGoods') === '1'
      ? [{ id: 63, product: 63, product_name: 'Kamera', name: 'Standart', price_recommended: '48', price_min: '45', barcode: '00063', currency: 'USD', cost_price: '30', category: 2 }]
      : []),
  ].map(row => ({ stock_quantity: '100', cost_price: '5000', currency: 'UZS', unit: 'dona', category: 1, expired_batches: [], ...row }));
  const tenant = {
    id: 7, name: 'Birinchi do‘kon', description: '', address: 'Toshkent', phone_number: '+998901234567', usd_rate: '12800', manual_usd_rate: '12800',
    telegram_group_id: '', daily_report_target: 'personal', shift_report_target: 'both', low_stock_report_target: 'group',
    notify_on_sale: false, notify_on_debt: true, notify_web_reports: true, notify_web_low_stock: true,
    daily_report_time: '22:00:00', low_stock_report_time: '09:00:00', low_stock_frequency: 'daily', low_stock_weekday: 1, low_stock_day_of_month: 1,
    receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' },
    settings_revision: 'r1',
  };
  // One customer, so a sale can carry a buyer and get an A4 invoice.
  const customers = [{
    id: 11, name: 'Aziz aka', phone_number: '+998901112233', debt_balance_uzs: '0.00', debt_balance_usd: '0.00', debt_limit_uzs: null,
    target_tenant: null, target_tenant_name: null, debt_due_date: null, note: '', is_active: true, created_at: '2026-11-01T06:00:00Z', last_payment: null,
  }];
  const money = cents => (cents / 100).toFixed(2);
  const cents = value => Math.round(Number(value) * 100);
  const settings = () => ({
    sale_message_target: 'both', debt_message_target: 'both', can_manage: role === 'owner', owner_telegram_linked: false, telegram_group_set: false,
    max_discount_percent: qa.limit, can_give_discount: role !== 'cashier', discount_limit_percent: role === 'owner' ? null : qa.limit,
    can_sell_in_usd: role === 'owner',
  });

  // The server's plan: line discounts, then the receipt discount shared by what is left.
  const plan = body => {
    const lines = body.items.map(item => ({ id: item.product_variant_id, base: Math.round(Number(item.quantity) * cents(item.unit_price)), request: item.discount || null }))
      .sort((a, b) => a.id - b.id);
    for (const line of lines) {
      const request = line.request;
      line.lineOff = !request ? 0 : request.kind === 'percent' ? Math.round(line.base * Number(request.value) / 100) : cents(request.value);
      line.after = line.base - line.lineOff;
    }
    const left = lines.reduce((sum, line) => sum + line.after, 0);
    const receipt = body.discount || null;
    const receiptOff = !receipt ? 0 : receipt.kind === 'percent' ? Math.round(left * Number(receipt.value) / 100) : cents(receipt.value);
    let given = 0;
    const shares = lines.map(line => {
      const exact = receiptOff * line.after, whole = Math.floor(exact / left);
      given += whole;
      return { line, whole, rest: exact - whole * left };
    });
    [...shares].sort((a, b) => b.rest - a.rest || a.line.id - b.line.id).slice(0, receiptOff - given).forEach(share => { share.whole += 1; });
    for (const share of shares) Object.assign(share.line, { share: share.whole, total: share.line.after - share.whole });
    return { lines, receipt, receiptOff, left };
  };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const name = id => variants.find(row => row.id === id)?.product_name || 'Tovar';
  const sellOne = (body, made) => {
    const asked = Boolean(body.discount) || body.items.some(item => item.discount);
    if (asked && role === 'cashier') return json({ detail: 'Chegirma berishga ruxsatingiz yo‘q. Do‘kon egasidan “Chegirma berish” ruxsatini so‘rang.' }, 400);
    const { lines, receipt, receiptOff } = plan(body);
    if (asked && role === 'senior') {
      const limit = Number(qa.limit);
      for (const line of lines) {
        const own = line.lineOff / line.base, share = line.after ? line.share / line.after : 0;
        const combined = (1 - (1 - own) * (1 - share)) * 100;
        if (combined > limit + 1e-6) {
          return json({ detail: `Chegirma chegarasi ${limit}%: «${name(line.id)}» uchun jami chegirma ${Math.ceil(combined * 100) / 100}% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.` }, 400);
        }
      }
    }
    const id = 801 + qa.sales.length + made;
    const total = lines.reduce((sum, line) => sum + line.total, 0);
    const linesOff = lines.reduce((sum, line) => sum + line.lineOff, 0);
    const before = lines.reduce((sum, line) => sum + line.base, 0);
    const buyer = customers.find(row => row.id === Number(body.counterparty_id)) || null;
    // F-04: a mixed receipt's parts add up to its total, as the server checks.
    let parts = { [body.payment_type]: money(total) };
    if (body.payment_type === 'mixed') {
      const asked = Object.entries(body.payments || {}).filter(([, value]) => cents(value) > 0);
      const paid = asked.reduce((sum, [, value]) => sum + cents(value), 0);
      if (paid !== total) return json({ detail: `To‘lov qismlari jami ${paid / 100} so‘m, chek esa ${total / 100} so‘m: ular teng bo‘lishi kerak.` }, 400);
      if (asked.some(([kind]) => kind === 'debt') && !buyer) return json({ detail: 'Qarz (nasiya) savdosi uchun kontragent tanlanishi shart.' }, 400);
      parts = Object.fromEntries(['cash', 'card', 'debt'].filter(kind => cents(body.payments[kind] || 0) > 0).map(kind => [kind, money(cents(body.payments[kind]))]));
    }
    const labels = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya' };
    const sale = {
      id, receipt_number: `REC-${id}`, public_token: `${'Q'.repeat(40)}${id}`, created_at: '2026-12-06T09:20:00Z',
      counterparty: buyer?.id ?? null, counterparty_name: buyer?.name ?? null, currency: body.currency || 'UZS', payment_type: body.payment_type, status: 'completed',
      payment_parts: parts,
      payment_type_display: body.payment_type === 'mixed'
        ? 'Aralash: ' + Object.entries(parts).map(([kind, value]) => `${labels[kind].toLowerCase()} ${Number(value).toLocaleString('ru-RU').replace(/\s/g, ' ')}`).join(', ')
        : labels[body.payment_type],
      total_amount: money(total), net_amount: money(total), subtotal_amount: money(total), tax_amount: '0.00', refunded_amount: '0.00',
      sold_by_name: role === 'owner' ? 'Sessiya Sinov' : 'Kassir Katta', idempotency_key: body.idempotency_key,
      store_name: 'Birinchi do‘kon', store_address: 'Toshkent', store_phone: '+998901234567',
      discount: linesOff + receiptOff > 0 ? {
        version: 1, kind: receipt?.kind ?? null, value: receipt ? Number(receipt.value).toFixed(2) : null,
        lines: money(linesOff), receipt: money(receiptOff), amount: money(linesOff + receiptOff), total_before: money(before),
      } : null,
      receipt_snapshot: {
        version: 1, document_parties: { version: 1, cashier_name: 'Sessiya Sinov', customer_name: buyer?.name ?? '', customer_phone: buyer?.phone_number ?? '', recipient_store_name: null },
        store_name: 'Birinchi do‘kon', seller_name: 'Sinov MChJ', seller_tax_identifier: '123456789', tax_regime: 'aos',
        is_vat_payer: false, vat_rate: '0', price_includes_vat: true, receipt_show_cashier: true, receipt_show_customer: true,
        ...(body.usd_rate ? { usd_sale: { rate: Number(body.usd_rate).toFixed(2) } } : {}),
      },
      items: lines.map((line, index) => {
        const item = body.items.find(row => row.product_variant_id === line.id);
        const request = line.request;
        return {
          id: id * 10 + index, product_name: name(line.id), product_variant_name: 'Standart', unit: 'dona',
          quantity: Number(item.quantity).toFixed(3), voided_quantity: '0.000', unit_price: money(cents(item.unit_price)),
          total_price: money(line.total), tax_amount: '0.00',
          discount: line.lineOff + line.share > 0 ? {
            version: 1, kind: request?.kind ?? null, value: request ? Number(request.value).toFixed(2) : null,
            line: money(line.lineOff), receipt: money(line.share), amount: money(line.lineOff + line.share),
          } : null,
        };
      }),
    };
    return sale;
  };
  // As the server does: dollar goods go on their own dollar receipt, unless the whole sale is in dollars.
  const sell = body => {
    const known = qa.sales.filter(sale => sale.idempotency_key === body.idempotency_key);
    if (known.length) return json(known, 201);
    const groups = {};
    for (const item of body.items) {
      const currency = body.usd_rate ? 'USD' : variants.find(row => row.id === item.product_variant_id)?.currency || 'UZS';
      (groups[currency] ||= []).push(item);
    }
    const split = Object.keys(groups).length > 1;
    if (split && body.payment_type === 'mixed') return json({ detail: 'Aralash to‘lov bitta valyutadagi chek uchun.' }, 400);
    if (split && body.discount) return json({ detail: 'Chek chegirmasi bitta valyutadagi chek uchun: dollar va so‘mdagi tovarlar alohida chek bo‘ladi.' }, 400);
    const made = [];
    for (const [currency, items] of Object.entries(groups)) {
      const sale = sellOne({ ...body, currency, items }, made.length);
      if (sale instanceof Response) return sale;
      made.push(sale);
    }
    keep('discountQA.sales', [...qa.sales, ...made]);
    return json(made, 201);
  };

  // The open shift and one Z-report, both carrying what discounts took off their sales.
  const shiftTotals = () => {
    const sales = qa.sales;
    const sum = pick => money(sales.reduce((total, sale) => total + cents(pick(sale)), 0));
    return {
      total_sale_cash_uzs: sum(sale => (sale.payment_type === 'cash' ? sale.total_amount : 0)), total_sale_cash_usd: '0.00',
      total_sale_card_uzs: sum(sale => (sale.payment_type === 'card' ? sale.total_amount : 0)), total_sale_card_usd: '0.00',
      total_sale_debt_uzs: '0.00', total_sale_debt_usd: '0.00', total_extra_income_uzs: '0.00', total_extra_income_usd: '0.00',
      total_expenses_uzs: '0.00', total_expenses_usd: '0.00', refund_cash_uzs: '0.00', refund_cash_usd: '0.00',
      refund_card_uzs: '0.00', refund_card_usd: '0.00', voided_debt_uzs: '0.00', voided_debt_usd: '0.00',
      collected_debt_cash_uzs: '0.00', collected_debt_cash_usd: '0.00',
      discount_uzs: sum(sale => sale.discount?.amount || 0), discount_usd: '0.00',
    };
  };
  const report = () => {
    const totals = shiftTotals();
    const cash = money(cents('200000') + cents(totals.total_sale_cash_uzs));
    return {
      id: 9, date: '2026-12-06', closed_at: '2026-12-06T14:00:00Z', closed_by_name: 'Sessiya Sinov', tenant_name: 'Birinchi do‘kon',
      opening_cash_uzs: '200000.00', opening_cash_usd: '0.00', expected_cash_uzs: cash, expected_cash_usd: '0.00',
      actual_cash_uzs: cash, actual_cash_usd: '0.00', discrepancy_uzs: '0.00', discrepancy_usd: '0.00', incomes: [], expenses: [], ...totals,
    };
  };

  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    const mine = path === '/api/v1/catalog/variants/' || path === '/api/v1/tenants/current/' || path.startsWith('/api/v1/sales/') || path.startsWith('/api/v1/cashbox/');
    if (!mine) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const page = Number(url.searchParams.get('page')) || 1, size = Number(url.searchParams.get('page_size')) || 20;
    const paged = rows => json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size) });
    let match;
    if (path === '/api/v1/catalog/variants/') {
      const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean).map(Number);
      const search = (url.searchParams.get('search') || url.searchParams.get('lookup') || '').toLowerCase();
      const rows = variants.filter(row => (!ids.length || ids.includes(row.id)) && (!search || row.product_name.toLowerCase().includes(search) || row.barcode === search));
      return json(ids.length ? rows : { count: rows.length, next: null, previous: null, results: rows });
    }
    if (path === '/api/v1/tenants/current/') return json(tenant);
    if (path === '/api/v1/sales/pos-settings/') {
      if (method === 'PATCH') {
        if (role !== 'owner') return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
        const value = String(body?.max_discount_percent ?? '');
        if (!/^\d{1,3}(\.\d{1,2})?$/.test(value) || Number(value) > 100) return json({ max_discount_percent: ['0 dan 100 gacha bo‘lsin.'] }, 400);
        keep('discountQA.limit', Number(value).toFixed(2));
      }
      return json(settings());
    }
    if (path === '/api/v1/sales/counterparties/' && method === 'GET') {
      const search = (url.searchParams.get('search') || '').toLowerCase();
      return paged(customers.filter(row => !search || row.name.toLowerCase().includes(search) || row.phone_number.includes(search)));
    }
    if ((match = path.match(/^\/api\/v1\/sales\/counterparties\/(\d+)\/$/))) return json(customers.find(row => row.id === Number(match[1])));
    if ((match = path.match(/^\/api\/v1\/sales\/debt-limits\/(\d+)\/$/))) {
      return json({ counterparty_id: Number(match[1]), counterparty_name: 'Aziz aka', limit_uzs: null, debt_uzs: '0.00', available_uzs: null,
        updated_at: null, updated_by_name: null, can_manage: role === 'owner' });
    }
    if (path === '/api/v1/sales/' && method === 'POST') return sell(body);
    if (path === '/api/v1/sales/' && method === 'GET') return paged([...qa.sales].reverse());
    if ((match = path.match(/^\/api\/v1\/sales\/(\d+)\/$/))) {
      const sale = qa.sales.find(row => row.id === Number(match[1]));
      return sale ? json(sale) : json({ detail: 'Topilmadi.' }, 404);
    }
    if ((match = path.match(/^\/api\/v1\/sales\/public\/receipt\/([^/]+)\/$/))) {
      const sale = qa.sales.find(row => row.public_token === decodeURIComponent(match[1]));
      return sale ? json(sale) : json({ detail: 'Chek topilmadi.' }, 404);
    }
    if (path === '/api/v1/cashbox/shift/current/') {
      return json({ id: 1, shift_id: 1, is_open: true, status: 'OPEN', opened_at: '2026-12-06T04:00:00Z', shift_start: '2026-12-06T04:00:00Z',
        opening_cash_uzs: '200000.00', opening_cash_usd: '0.00', expected_cash_uzs: report().expected_cash_uzs, expected_cash_usd: '0.00', ...shiftTotals() });
    }
    if (path === '/api/v1/cashbox/reports/') return paged([report()]);
    if (path === '/api/v1/cashbox/reports/9/') return json(report());
    if (path === '/api/v1/cashbox/expenses/' || path === '/api/v1/cashbox/income/') return paged([]);
    return previous(input, options);
  };
}
