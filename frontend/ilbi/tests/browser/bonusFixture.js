// Synthetic till and bonus API for tests/bonus.browser.mjs (F-10). Installed after
// installAuthFixture: it answers its own routes and hands the rest on. Like the server
// (apps/sales/bonus.py) it picks the tier a receipt's total falls into (the best percent when
// two overlap), caps what the points may cover at the shop's share, earns only from the money
// part, keeps a signed ledger behind every balance and refuses a receipt that would spend more
// than the card holds. Tiers, cards, the ledger, sales and the role live in sessionStorage, so
// a new page keeps them. No real API is ever called.
export function installBonusFixture() {
  // A cashier pays with points but never touches the tiers; the manager does both; "plain"
  // has neither permission, which is how a till with no bonus at all behaves.
  const BONUS_PERMISSIONS = {
    cashier: ['sales.use_bonus'],
    manager: ['sales.use_bonus', 'sales.manage_bonus'],
    plain: [],
  };
  const role = sessionStorage.getItem('bonusQA.role') || 'owner';
  if (role !== 'owner') {
    const permissions = ['sales.add_sale', 'sales.view_sale', 'sales.void_sale', 'catalog.view_product',
      'catalog.view_category', 'cashbox.manage_shift', 'sales.view_counterparty',
      ...(BONUS_PERMISSIONS[role] || [])];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, {
      role: 'staff', first_name: 'Kassir', last_name: role === 'manager' ? 'Menejer' : 'Oddiy',
      tenants: [tenant], permissions,
    });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const stored = (key, fallback) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
  const keep = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
  const today = '2026-12-07';

  const variants = [
    { id: 61, product: 61, product_name: 'Olma 1 kg', name: 'Standart', sku: 'OLM-1', price_recommended: '10000', price_min: '9000', barcode: '00061', category: 1 },
    { id: 62, product: 62, product_name: 'Asal 0.5 kg', name: 'Standart', sku: 'ASL-1', price_recommended: '25000', price_min: '20000', barcode: '00062', category: 2 },
  ].map(row => ({ stock_quantity: '100', cost_price: '5000', currency: 'UZS', unit: 'dona', expired_batches: [], ...row }));
  const categories = [{ id: 1, name: 'Mevalar', parent: null, currency: 'UZS' }, { id: 2, name: 'Ichimliklar', parent: null, currency: 'UZS' }];
  const customers = [
    {
      id: 11, name: 'Aziz aka', phone_number: '+998901112233', debt_balance_uzs: '0.00', debt_balance_usd: '0.00', debt_limit_uzs: null,
      target_tenant: null, target_tenant_name: null, debt_due_date: null, note: '', is_active: true, created_at: '2026-11-01T06:00:00Z', last_payment: null,
    },
    {
      id: 12, name: 'Dilnoza opa', phone_number: '+998905556677', debt_balance_uzs: '0.00', debt_balance_usd: '0.00', debt_limit_uzs: null,
      target_tenant: null, target_tenant_name: null, debt_due_date: null, note: '', is_active: true, created_at: '2026-11-02T06:00:00Z', last_payment: null,
    },
  ];
  const tenant = {
    id: 7, name: 'Birinchi do‘kon', description: '', address: 'Toshkent', phone_number: '+998901234567', usd_rate: '12800', manual_usd_rate: '12800',
    telegram_group_id: '', daily_report_target: 'personal', shift_report_target: 'both', low_stock_report_target: 'group',
    notify_on_sale: false, notify_on_debt: true, notify_web_reports: true, notify_web_low_stock: true,
    daily_report_time: '22:00:00', low_stock_report_time: '09:00:00', low_stock_frequency: 'daily', low_stock_weekday: 1, low_stock_day_of_month: 1,
    receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' },
    settings_revision: 'r1',
  };

  // Two tiers: 1% on every receipt, 3% once a receipt passes 50 000. Aziz aka already has
  // points from an earlier receipt; Dilnoza opa has none.
  const SEED_RULES = [
    { id: 3, name: 'Oddiy mijoz', percent: '1.00', min_total: null, max_total: null, is_active: true,
      created_at: '2026-12-01T06:00:00Z', updated_at: '2026-12-01T06:00:00Z', updated_by_name: 'Sessiya Sinov' },
    { id: 4, name: 'Oltin mijoz', percent: '3.00', min_total: '50000.00', max_total: null, is_active: true,
      created_at: '2026-12-01T06:05:00Z', updated_at: '2026-12-01T06:05:00Z', updated_by_name: 'Sessiya Sinov' },
  ];
  const SEED_ENTRIES = [
    { id: 1, counterparty: 11, kind: 'accrual', kind_display: 'Yig‘ildi', amount: '12500.00', balance_after: '12500.00',
      receipt_number: 'REC-700', sale: null, rule_name: 'Oltin mijoz', percent: '3.00', note: '', created_at: '2026-12-05T10:00:00Z' },
  ];

  const qa = window.bonusQA = {
    role,
    requests: [],
    get rules() { return stored('bonusQA.rules', SEED_RULES); },
    get entries() { return stored('bonusQA.entries', SEED_ENTRIES); },
    get sales() { return stored('bonusQA.sales', []); },
    get cap() { return stored('bonusQA.cap', '30.00'); },
  };

  const money = cents => (cents / 100).toFixed(2);
  const cents = value => Math.round(Number(value) * 100);
  const sumText = value => {
    const text = (Math.round(Number(value) * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return text.endsWith('.00') ? text.slice(0, -3) : text;
  };
  const KINDS = {
    accrual: 'Yig‘ildi', accrual_reversal: 'Qaytarildi', spend: 'Ishlatildi',
    spend_return: 'Qaytib keldi', correction: 'Qo‘lda tuzatildi',
  };
  const balanceOf = id => qa.entries.filter(row => row.counterparty === id).reduce((sum, row) => sum + cents(row.amount), 0);
  const totalOf = (id, credit) => qa.entries.filter(row => row.counterparty === id && (cents(row.amount) > 0) === credit)
    .reduce((sum, row) => sum + Math.abs(cents(row.amount)), 0);

  // One ledger entry; the balance is always the entries behind it, as on the server.
  function entry(id, fields) {
    const rows = qa.entries;
    const row = {
      id: Math.max(0, ...rows.map(item => item.id)) + 1, counterparty: id, receipt_number: '', sale: null,
      rule_name: '', percent: null, note: '', created_at: '2026-12-07T09:30:00Z',
      ...fields,
      kind_display: KINDS[fields.kind],
      amount: money(cents(fields.amount)),
      balance_after: money(balanceOf(id) + cents(fields.amount)),
    };
    keep('bonusQA.entries', [...rows, row]);
    return row;
  }

  // A balance changed behind the till's back, so the next sale meets the server's refusal.
  qa.spendElsewhere = (id, amount) => entry(id, { kind: 'spend', amount: `-${amount}`, note: 'Boshqa kassada' });

  const running = () => qa.rules.filter(row => row.is_active);
  // The tier a receipt falls into: the best percent, then the higher floor (the server's order).
  const ruleFor = total => {
    const fit = running().filter(row => (row.min_total === null || cents(total) >= cents(row.min_total))
      && (row.max_total === null || cents(total) <= cents(row.max_total)));
    return fit.sort((a, b) => Number(b.percent) - Number(a.percent)
      || cents(b.min_total || 0) - cents(a.min_total || 0) || b.id - a.id)[0] || null;
  };
  const describe = row => {
    const percent = `${Number(row.percent)}%`;
    if (row.min_total === null && row.max_total === null) return `Har qanday chekka — ${percent}`;
    if (row.max_total === null) return `${sumText(row.min_total)} UZS dan yuqori cheklarga — ${percent}`;
    if (row.min_total === null) return `${sumText(row.max_total)} UZS gacha cheklarga — ${percent}`;
    return `${sumText(row.min_total)} – ${sumText(row.max_total)} UZS cheklarga — ${percent}`;
  };
  const earnedFor = (total, spent) => {
    const rule = ruleFor(total);
    const base = cents(total) - cents(spent);
    if (!rule || base <= 0) return { rule, earned: 0 };
    return { rule, earned: Math.round((base * Number(rule.percent)) / 100) };
  };
  const spendable = (id, total) => {
    const left = balanceOf(id);
    if (left <= 0) return 0;
    return Math.min(left, Math.floor((cents(total) * Number(qa.cap)) / 100));
  };
  const canUse = () => role === 'owner' || (BONUS_PERMISSIONS[role] || []).includes('sales.use_bonus');
  const canManage = () => role === 'owner' || (BONUS_PERMISSIONS[role] || []).includes('sales.manage_bonus');

  const tillState = (id, total) => {
    const rules = running();
    const state = { rules: rules.map(row => ({ id: row.id, name: row.name, percent: row.percent, text: describe(row) })), rules_running: rules.length };
    if (id === null) return { ...state, can_use: canUse(), found: false };
    const customer = customers.find(row => row.id === id);
    Object.assign(state, {
      counterparty: id, name: customer.name, phone_number: customer.phone_number, balance: money(balanceOf(id)),
    });
    if (total !== null) {
      const { rule, earned } = earnedFor(total, 0);
      Object.assign(state, {
        spendable: money(spendable(id, total)), earns: money(earned),
        earns_percent: rule ? rule.percent : null, earns_rule: rule ? rule.name : null,
      });
    }
    return { ...state, can_use: canUse(), found: true };
  };

  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const noContent = () => new Response(null, { status: 204 });

  const ruleRow = row => ({
    ...row, text: describe(row),
    earned: money(qa.entries.filter(item => item.rule_name === row.name && item.kind === 'accrual')
      .reduce((sum, item) => sum + cents(item.amount), 0)),
    customers: new Set(qa.entries.filter(item => item.rule_name === row.name && item.kind === 'accrual')
      .map(item => item.counterparty)).size,
  });

  const settings = () => ({
    sale_message_target: 'both', debt_message_target: 'both', can_manage: role === 'owner', owner_telegram_linked: false, telegram_group_set: false,
    max_discount_percent: '0.00', can_give_discount: true, discount_limit_percent: null, promotions_running: 0,
    can_use_bonus: canUse(), bonus_rules_running: running().length, bonus_max_spend_percent: qa.cap,
  });

  // The sale: the points asked for are checked against the card, then the rest earns.
  const sell = body => {
    const known = qa.sales.find(sale => sale.idempotency_key === body.idempotency_key);
    if (known) return json([known], 201);
    const lines = body.items.map(item => ({
      key: item.product_variant_id, label: variants.find(row => row.id === item.product_variant_id)?.product_name || 'Tovar',
      quantity: Number(item.quantity), price: Number(item.unit_price),
    }));
    const total = lines.reduce((sum, line) => sum + Math.round(line.quantity * line.price * 100), 0);
    const parts = body.payments || { [body.payment_type]: money(total) };
    const spent = cents(parts.bonus || 0);
    const buyer = customers.find(row => row.id === Number(body.counterparty_id)) || null;
    if (spent > 0) {
      if (!buyer) return json({ detail: 'Bonus ball bilan to‘lash uchun mijozni tanlang.' }, 400);
      if (!canUse()) return json({ detail: 'Bonus ball bilan to‘lash uchun ruxsat yo‘q.' }, 403);
      if (spent > balanceOf(buyer.id)) {
        return json({ detail: `Mijozning bonus balli yetmaydi: qoldiq ${sumText(money(balanceOf(buyer.id)))} UZS.` }, 400);
      }
      const cap = Math.floor((total * Number(qa.cap)) / 100);
      if (spent > cap) return json({ detail: `Bu chekda bonus ko‘pi bilan ${sumText(money(cap))} UZS ishlatiladi.` }, 400);
    }
    const id = 801 + qa.sales.length;
    const number = `REC-${id}`;
    if (spent > 0) entry(buyer.id, { kind: 'spend', amount: money(-spent), receipt_number: number, sale: id });
    const { rule, earned } = buyer ? earnedFor(money(total), money(spent)) : { rule: null, earned: 0 };
    if (earned > 0) {
      entry(buyer.id, { kind: 'accrual', amount: money(earned), receipt_number: number, sale: id, rule_name: rule.name, percent: rule.percent });
    }
    const kinds = Object.entries(parts).filter(([, value]) => cents(value) > 0);
    const type = kinds.length > 1 || (kinds.length === 1 && kinds[0][0] === 'bonus') ? 'mixed' : (kinds[0]?.[0] || 'cash');
    const sale = {
      id, receipt_number: number, public_token: `${'B'.repeat(40)}${id}`, created_at: '2026-12-07T09:30:00Z',
      counterparty: buyer?.id ?? null, counterparty_name: buyer?.name ?? null, currency: 'UZS',
      payment_type: type, payment_parts: Object.fromEntries(kinds.map(([kind, value]) => [kind, money(cents(value))])),
      payment_type_display: { cash: 'Naqd', card: 'Karta', debt: 'Nasiya', mixed: 'Aralash' }[type] || 'Naqd',
      status: 'completed', total_amount: money(total), net_amount: money(total), subtotal_amount: money(total),
      tax_amount: '0.00', refunded_amount: '0.00', sold_by_name: role === 'owner' ? 'Sessiya Sinov' : 'Kassir Menejer',
      idempotency_key: body.idempotency_key, store_name: 'Birinchi do‘kon', store_address: 'Toshkent', store_phone: '+998901234567',
      promotion: null, discount: null,
      bonus: spent > 0 || earned > 0 ? {
        version: 1, spent: money(spent), earned: money(earned), balance_after: money(balanceOf(buyer.id)),
        rule: rule?.id ?? null, rule_name: rule?.name ?? '', percent: rule?.percent ?? null,
      } : null,
      receipt_snapshot: {
        version: 1, document_parties: { version: 1, cashier_name: 'Sessiya Sinov', customer_name: buyer?.name ?? '', customer_phone: buyer?.phone_number ?? '', recipient_store_name: null },
        store_name: 'Birinchi do‘kon', seller_name: 'Sinov MChJ', seller_tax_identifier: '123456789', tax_regime: 'aos',
        is_vat_payer: false, vat_rate: '0', price_includes_vat: true, receipt_show_cashier: true, receipt_show_customer: true,
      },
      items: lines.map((line, index) => ({
        id: id * 10 + index, product_name: line.label, product_variant_name: 'Standart', unit: 'dona',
        quantity: line.quantity.toFixed(3), voided_quantity: '0.000', unit_price: money(cents(line.price)),
        total_price: money(Math.round(line.quantity * line.price * 100)), tax_amount: '0.00', promotion: null, discount: null,
      })),
    };
    keep('bonusQA.sales', [...qa.sales, sale]);
    return json([sale], 201);
  };

  const partSum = kind => money(qa.sales.reduce((total, sale) => total + cents(sale.payment_parts[kind] || 0), 0));
  const shiftTotals = () => ({
    total_sale_cash_uzs: partSum('cash'), total_sale_cash_usd: '0.00',
    total_sale_card_uzs: partSum('card'), total_sale_card_usd: '0.00',
    total_sale_debt_uzs: partSum('debt'), total_sale_debt_usd: '0.00',
    total_extra_income_uzs: '0.00', total_extra_income_usd: '0.00', total_expenses_uzs: '0.00', total_expenses_usd: '0.00',
    refund_cash_uzs: '0.00', refund_cash_usd: '0.00', refund_card_uzs: '0.00', refund_card_usd: '0.00',
    voided_debt_uzs: '0.00', voided_debt_usd: '0.00', collected_debt_cash_uzs: '0.00', collected_debt_cash_usd: '0.00',
    discount_uzs: '0.00', discount_usd: '0.00', promotion_uzs: '0.00', promotion_usd: '0.00',
    bonus_uzs: partSum('bonus'), bonus_usd: '0.00',
  });
  const report = () => {
    const totals = shiftTotals();
    const cash = money(cents('200000') + cents(totals.total_sale_cash_uzs));
    return {
      id: 9, date: today, closed_at: '2026-12-07T14:00:00Z', closed_by_name: 'Sessiya Sinov', tenant_name: 'Birinchi do‘kon',
      opening_cash_uzs: '200000.00', opening_cash_usd: '0.00', expected_cash_uzs: cash, expected_cash_usd: '0.00',
      actual_cash_uzs: cash, actual_cash_usd: '0.00', discrepancy_uzs: '0.00', discrepancy_usd: '0.00', incomes: [], expenses: [], ...totals,
    };
  };

  const reportRows = (query, since, until) => {
    const within = row => (!since || row.created_at >= `${since}T00:00:00Z`) && (!until || row.created_at <= `${until}T23:59:59Z`);
    const text = (query || '').toLowerCase();
    return customers
      .filter(row => balanceOf(row.id) !== 0 || qa.entries.some(item => item.counterparty === row.id))
      .filter(row => !text || row.name.toLowerCase().includes(text) || row.phone_number.includes(text))
      .map(row => {
        const mine = qa.entries.filter(item => item.counterparty === row.id);
        const period = mine.filter(within);
        const sum = (rows, credit) => money(rows.filter(item => (cents(item.amount) > 0) === credit)
          .reduce((total, item) => total + Math.abs(cents(item.amount)), 0));
        return {
          counterparty: row.id, name: row.name, phone_number: row.phone_number, balance: money(balanceOf(row.id)),
          earned: money(totalOf(row.id, true)), spent: money(totalOf(row.id, false)),
          period_earned: sum(period, true), period_spent: sum(period, false),
          updated_at: mine.at(-1)?.created_at || row.created_at,
        };
      })
      .sort((a, b) => cents(b.balance) - cents(a.balance));
  };

  const saveRule = (body, current) => {
    const row = {
      ...(current || { id: Math.max(4, ...qa.rules.map(item => item.id)) + 1, created_at: '2026-12-07T10:00:00Z', is_active: true }),
      ...Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'id')),
      updated_at: '2026-12-07T10:00:00Z', updated_by_name: 'Sessiya Sinov',
    };
    row.percent = Number(row.percent).toFixed(2);
    row.min_total = row.min_total == null || row.min_total === '' ? null : Number(row.min_total).toFixed(2);
    row.max_total = row.max_total == null || row.max_total === '' ? null : Number(row.max_total).toFixed(2);
    keep('bonusQA.rules', current ? qa.rules.map(item => (item.id === row.id ? row : item)) : [...qa.rules, row]);
    return row;
  };

  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    const mine = path.startsWith('/api/v1/catalog/variants/') || path.startsWith('/api/v1/catalog/categories/')
      || path === '/api/v1/tenants/current/' || path.startsWith('/api/v1/sales/') || path.startsWith('/api/v1/cashbox/');
    if (!mine) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const page = Number(url.searchParams.get('page')) || 1, size = Number(url.searchParams.get('page_size')) || 20;
    const paged = rows => json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size) });
    let match;
    if (path === '/api/v1/catalog/variants/') {
      const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean).map(Number);
      const lookup = (url.searchParams.get('lookup') || '').toLowerCase();
      const search = (url.searchParams.get('search') || '').toLowerCase();
      if (lookup) return paged(variants.filter(row => row.barcode === lookup || row.sku.toLowerCase() === lookup));
      const rows = variants.filter(row => (!ids.length || ids.includes(row.id))
        && (!search || row.product_name.toLowerCase().includes(search) || row.sku.toLowerCase().includes(search)));
      return json(ids.length ? rows : { count: rows.length, next: null, previous: null, results: rows });
    }
    if (path === '/api/v1/catalog/categories/') return json(categories);
    if (path === '/api/v1/tenants/current/') return json(tenant);
    if (path === '/api/v1/sales/pos-settings/') return json(settings());

    if (path === '/api/v1/sales/bonus/rules/') {
      if (!canManage()) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
      if (method === 'POST') return json(ruleRow(saveRule(body, null)), 201);
      const rows = qa.rules.map(ruleRow)
        .sort((a, b) => Number(a.is_active === false) - Number(b.is_active === false)
          || cents(a.min_total || 0) - cents(b.min_total || 0) || a.id - b.id);
      return json({ rules: rows, max_spend_percent: qa.cap, can_manage: true });
    }
    if ((match = path.match(/^\/api\/v1\/sales\/bonus\/rules\/(\d+)\/$/))) {
      if (!canManage()) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
      const current = qa.rules.find(row => row.id === Number(match[1]));
      if (!current) return json({ detail: 'Topilmadi.' }, 404);
      if (method === 'PATCH') return json(ruleRow(saveRule(body, current)));
      if (method === 'DELETE') {
        if (cents(ruleRow(current).earned)) {
          return json({ detail: 'Bu qoida bo‘yicha ball yig‘ilgan: uni o‘chirib bo‘lmaydi, to‘xtatib qo‘ying.' }, 400);
        }
        keep('bonusQA.rules', qa.rules.filter(row => row.id !== current.id));
        return noContent();
      }
      return json(ruleRow(current));
    }
    if (path === '/api/v1/sales/bonus/settings/' && method === 'PATCH') {
      if (!canManage()) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
      keep('bonusQA.cap', Number(body.bonus_max_spend_percent).toFixed(2));
      return json({ max_spend_percent: qa.cap });
    }
    if (path === '/api/v1/sales/bonus/report/') {
      if (!canManage()) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
      const rows = reportRows(url.searchParams.get('q'), url.searchParams.get('dan'), url.searchParams.get('gacha'));
      const sum = key => money(rows.reduce((total, row) => total + cents(row[key]), 0));
      return json({
        rows,
        totals: { customers: rows.length, balance: sum('balance'), period_earned: sum('period_earned'), period_spent: sum('period_spent') },
        can_export: role === 'owner',
      });
    }
    if ((match = path.match(/^\/api\/v1\/sales\/bonus\/customer\/(\d+)\/$/))) {
      const id = Number(match[1]);
      if (!customers.some(row => row.id === id)) return json({ detail: 'Topilmadi.' }, 404);
      if (method === 'POST') {
        if (!canManage()) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
        const amount = cents(body.amount);
        if (amount < 0 && -amount > balanceOf(id)) {
          return json({ detail: `Qoldiqdan ko‘p ball ayirib bo‘lmaydi: qoldiq ${sumText(money(balanceOf(id)))} UZS.` }, 400);
        }
        const row = entry(id, { kind: 'correction', amount: money(amount), note: body.note });
        return json({ balance: row.balance_after, amount: row.amount }, 201);
      }
      const asked = url.searchParams.get('chek');
      if (asked && !/^\d+(\.\d+)?$/.test(asked)) return json({ detail: 'Chek summasi noto‘g‘ri.' }, 400);
      const state = tillState(id, asked ? Number(asked) : null);
      if (canManage()) state.entries = [...qa.entries.filter(row => row.counterparty === id)].reverse();
      return json(state);
    }
    if (path === '/api/v1/sales/bonus/pos/') {
      const digits = (url.searchParams.get('telefon') || '').replace(/\D/g, '').slice(-9);
      const asked = url.searchParams.get('chek');
      const found = url.searchParams.get('mijoz')
        ? customers.find(row => row.id === Number(url.searchParams.get('mijoz')))
        : customers.find(row => digits && row.phone_number.endsWith(digits));
      return json(tillState(found ? found.id : null, asked ? Number(asked) : null));
    }

    if (path === '/api/v1/sales/counterparties/' && method === 'GET') {
      const search = (url.searchParams.get('search') || '').toLowerCase();
      return paged(customers.filter(row => !search || row.name.toLowerCase().includes(search) || row.phone_number.includes(search)));
    }
    if ((match = path.match(/^\/api\/v1\/sales\/counterparties\/(\d+)\/$/))) return json(customers.find(row => row.id === Number(match[1])));
    if ((match = path.match(/^\/api\/v1\/sales\/debt-limits\/(\d+)\/$/))) {
      return json({ counterparty_id: Number(match[1]), counterparty_name: 'Aziz aka', limit_uzs: null, debt_uzs: '0.00',
        available_uzs: null, updated_at: null, updated_by_name: null, can_manage: role === 'owner' });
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
      return json({ id: 1, shift_id: 1, is_open: true, status: 'OPEN', opened_at: '2026-12-07T04:00:00Z', shift_start: '2026-12-07T04:00:00Z',
        opening_cash_uzs: '200000.00', opening_cash_usd: '0.00', expected_cash_uzs: report().expected_cash_uzs, expected_cash_usd: '0.00', ...shiftTotals() });
    }
    if (path === '/api/v1/cashbox/reports/') return paged([report()]);
    if (path === '/api/v1/cashbox/reports/9/') return json(report());
    if (path === '/api/v1/cashbox/expenses/' || path === '/api/v1/cashbox/income/') return paged([]);
    return previous(input, options);
  };
}
