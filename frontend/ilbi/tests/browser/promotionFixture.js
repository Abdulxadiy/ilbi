// Synthetic till and promotions API for tests/promotions.browser.mjs (F-11). Installed after
// installAuthFixture: it answers its own routes and hands the rest on. Like the server
// (apps/sales/promotions.py) it plans gifts first from a shared unit pool, then the best percent
// per line (a min_total counted on the cart before promotions), suggests what one more unit would
// give, takes a cashier's discount off the promotion price, and refuses a sale with 409
// "promotions_changed" when the quote the till showed is no longer what the rules give. The shop
// pays no VAT here, so what came off a line's base is what the customer saved. Promotions, sales
// and the role live in sessionStorage, so a new page keeps them. No real API is ever called.
export function installPromotionFixture() {
  const role = sessionStorage.getItem('promotionsQA.role') || 'owner';
  if (role !== 'owner') {
    const permissions = ['sales.add_sale', 'sales.view_sale', 'sales.void_sale', 'catalog.view_product',
      'catalog.view_category', 'cashbox.manage_shift', 'sales.give_discount',
      ...(role === 'manager' ? ['sales.manage_promotions'] : [])];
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
    { id: 63, product: 63, product_name: 'Choy 100 g', name: 'Standart', sku: 'CHY-1', price_recommended: '15000', price_min: '12000', barcode: '00063', category: 2 },
  ].map(row => ({ stock_quantity: '100', cost_price: '5000', currency: 'UZS', unit: 'dona', expired_batches: [], ...row }));
  const categories = [
    { id: 1, name: 'Mevalar', parent: null, currency: 'UZS' },
    { id: 2, name: 'Ichimliklar', parent: null, currency: 'UZS' },
    { id: 3, name: 'Choylar', parent: 2, currency: 'UZS' },
  ];
  const customers = [{
    id: 11, name: 'Aziz aka', phone_number: '+998901112233', debt_balance_uzs: '0.00', debt_balance_usd: '0.00', debt_limit_uzs: null,
    target_tenant: null, target_tenant_name: null, debt_due_date: null, note: '', is_active: true, created_at: '2026-11-01T06:00:00Z', last_payment: null,
  }];
  const tenant = {
    id: 7, name: 'Birinchi do‘kon', description: '', address: 'Toshkent', phone_number: '+998901234567', usd_rate: '12800', manual_usd_rate: '12800',
    telegram_group_id: '', daily_report_target: 'personal', shift_report_target: 'both', low_stock_report_target: 'group',
    notify_on_sale: false, notify_on_debt: true, notify_web_reports: true, notify_web_low_stock: true,
    daily_report_time: '22:00:00', low_stock_report_time: '09:00:00', low_stock_frequency: 'daily', low_stock_weekday: 1, low_stock_day_of_month: 1,
    receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' },
    settings_revision: 'r1',
  };

  // Two promotions to start with: 2 + 1 on the apples, and 20% off the honey.
  const SEED = [
    {
      id: 5, name: '2 + 1 Olma', kind: 'gift', is_active: true, starts_on: null, ends_on: null,
      buy_variant: 61, buy_quantity: 2, gift_variant: 61, gift_quantity: 1, times_per_receipt: null,
      percent: null, scope: 'all', category: null, variants: [], min_total: null,
      created_at: '2026-12-01T06:00:00Z', updated_at: '2026-12-01T06:00:00Z', updated_by_name: 'Sessiya Sinov',
    },
    {
      id: 6, name: 'Asal haftaligi', kind: 'percent', is_active: true, starts_on: '2026-12-01', ends_on: '2026-12-31',
      buy_variant: null, buy_quantity: null, gift_variant: null, gift_quantity: null, times_per_receipt: null,
      percent: '20.00', scope: 'products', category: null, variants: [62], min_total: null,
      created_at: '2026-12-01T06:05:00Z', updated_at: '2026-12-01T06:05:00Z', updated_by_name: 'Sessiya Sinov',
    },
  ];

  const qa = window.promotionsQA = {
    role,
    requests: [],
    get rows() { return stored('promotionsQA.rows', SEED); },
    get sales() { return stored('promotionsQA.sales', []); },
    // A promotion changed behind the till's back, so the next sale meets a 409.
    change(id, fields) {
      keep('promotionsQA.rows', qa.rows.map(row => (row.id === id ? { ...row, ...fields } : row)));
    },
  };

  const money = cents => (cents / 100).toFixed(2);
  const cents = value => Math.round(Number(value) * 100);
  const qty = value => String(Math.round(Number(value) * 1000) / 1000);
  const percentText = value => String(Math.round(Number(value) * 100) / 100);
  const sumText = value => {
    const text = (Math.round(Number(value) * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return text.endsWith('.00') ? text.slice(0, -3) : text;
  };
  const label = id => {
    const row = variants.find(item => item.id === id);
    return row ? row.product_name : 'Tovar';
  };
  const running = rows => rows.filter(row => row.is_active
    && !(row.starts_on && row.starts_on > today) && !(row.ends_on && row.ends_on < today));

  // The server's planner: gifts from a shared pool, then the best percent each line qualifies for.
  const plan = lines => {
    const rows = running(qa.rows);
    const effects = [], hints = [];
    const pool = new Map(lines.map(line => [line.key, line.quantity]));
    const free = new Map(lines.map(line => [line.key, 0]));
    const byKey = new Map(lines.map(line => [line.key, line]));
    const give = (rule, line, count) => {
      const before = Math.round((line.quantity - free.get(line.key)) * line.price * 100);
      free.set(line.key, free.get(line.key) + count);
      const after = Math.round((line.quantity - free.get(line.key)) * line.price * 100);
      effects.push({ promotion: rule.id, name: rule.name, kind: 'gift', variant: line.key, off: before - after, free_quantity: count });
    };
    for (const rule of rows.filter(row => row.kind === 'gift').sort((a, b) => a.id - b.id)) {
      const buy = byKey.get(rule.buy_variant), gift = byKey.get(rule.gift_variant);
      if (!buy) continue;
      const n = rule.buy_quantity, m = rule.gift_quantity;
      if (rule.buy_variant === rule.gift_variant) {
        let groups = Math.floor(pool.get(buy.key) / (n + m));
        if (rule.times_per_receipt) groups = Math.min(groups, rule.times_per_receipt);
        if (groups) { pool.set(buy.key, pool.get(buy.key) - groups * (n + m)); give(rule, buy, groups * m); }
        const capped = rule.times_per_receipt !== null && groups >= rule.times_per_receipt;
        if (pool.get(buy.key) >= n && !capped) {
          const short = n + m - pool.get(buy.key);
          hints.push({ promotion: rule.id, name: rule.name, kind: 'gift', variant: buy.key, quantity: qty(short), add: true,
            text: `«${rule.name}»: «${buy.label}» dan yana ${qty(short)} dona qo‘shilsa, ${qty(m)} donasi sovg‘a bo‘ladi.` });
        }
        continue;
      }
      let groups = Math.floor(pool.get(buy.key) / n);
      if (rule.times_per_receipt) groups = Math.min(groups, rule.times_per_receipt);
      if (!groups) {
        hints.push({ promotion: rule.id, name: rule.name, kind: 'gift', variant: buy.key, quantity: qty(n - pool.get(buy.key)), add: false,
          text: `«${rule.name}»: «${buy.label}» dan yana ${qty(n - pool.get(buy.key))} dona olinsa, ${qty(m)} dona sovg‘a beriladi.` });
        continue;
      }
      const allowed = groups * m;
      const taken = gift ? Math.min(pool.get(gift.key), allowed) : 0;
      if (taken > 0) {
        const used = Math.ceil(taken / m);
        pool.set(buy.key, pool.get(buy.key) - used * n);
        pool.set(gift.key, pool.get(gift.key) - taken);
        give(rule, gift, taken);
      }
      if (allowed > taken) {
        hints.push({ promotion: rule.id, name: rule.name, kind: 'gift', variant: rule.gift_variant, quantity: qty(allowed - taken), add: true,
          text: `«${rule.name}»: yana ${qty(allowed - taken)} dona sovg‘a olish mumkin — sovg‘ani savatga qo‘shing.` });
      }
    }
    const total = lines.reduce((sum, line) => sum + Math.round(line.quantity * line.price * 100), 0);
    const covers = (rule, line) => {
      if (rule.scope === 'all') return true;
      if (rule.scope === 'products') return rule.variants.includes(line.key);
      const wanted = new Set([rule.category]);
      categories.filter(row => wanted.has(row.parent)).forEach(row => wanted.add(row.id));
      return wanted.has(line.category);
    };
    const percents = rows.filter(row => row.kind === 'percent');
    for (const line of [...lines].sort((a, b) => a.key - b.key)) {
      const left = Math.round((line.quantity - free.get(line.key)) * line.price * 100);
      if (left <= 1) continue;
      let best = null;
      for (const rule of percents) {
        if (rule.min_total !== null && total < cents(rule.min_total)) continue;
        if (covers(rule, line) && (!best || Number(rule.percent) > Number(best.percent))) best = rule;
      }
      if (!best) continue;
      const off = Math.min(Math.round(left * Number(best.percent) / 100), left - 1);
      if (off > 0) effects.push({ promotion: best.id, name: best.name, kind: 'percent', variant: line.key, off, percent: best.percent });
    }
    for (const rule of percents) {
      if (rule.min_total !== null && total < cents(rule.min_total) && lines.some(line => covers(rule, line))) {
        hints.push({ promotion: rule.id, name: rule.name, kind: 'percent', amount: money(cents(rule.min_total) - total),
          text: `«${rule.name}»: chek ${sumText(rule.min_total)} so‘mdan oshsa, ${percentText(rule.percent)}% chegirma `
            + `(yana ${sumText((cents(rule.min_total) - total) / 100)} so‘m).` });
      }
    }
    return { effects, hints, free };
  };

  const effectItem = effect => ({
    id: effect.promotion, name: effect.name, kind: effect.kind, off: money(effect.off),
    free_quantity: effect.free_quantity === undefined ? null : qty(effect.free_quantity),
    percent: effect.percent === undefined ? null : percentText(effect.percent),
  });
  // What the till shows and sends back. No VAT here, so the saving equals what came off the base.
  const quotePayload = result => {
    const byLine = new Map();
    for (const effect of result.effects) {
      if (!byLine.has(effect.variant)) byLine.set(effect.variant, []);
      byLine.get(effect.variant).push(effect);
    }
    let off = 0;
    const lines = [...byLine.entries()].sort((a, b) => a[0] - b[0]).map(([variant, effects]) => {
      const lineOff = effects.reduce((sum, effect) => sum + effect.off, 0);
      const freeUnits = effects.reduce((sum, effect) => sum + (effect.free_quantity || 0), 0);
      off += lineOff;
      return { variant, off: money(lineOff), amount: money(lineOff), free_quantity: freeUnits ? qty(freeUnits) : null, items: effects.map(effectItem) };
    });
    const claim = result.effects.map(effect => {
      const { id, ...item } = effectItem(effect);
      return { promotion: id, ...item, variant: effect.variant };
    });
    return { lines, claim, hints: result.hints, off: money(off), amount: money(off) };
  };
  const cartLines = text => (text || '').split(',').filter(Boolean).map(part => {
    const [key, quantity, price] = part.split(':');
    const variant = variants.find(row => row.id === Number(key));
    if (!variant) return null;
    return { key: Number(key), label: variant.product_name, category: variant.category,
      quantity: Number(quantity), price: price ? Number(price) : Number(variant.price_recommended) };
  }).filter(line => line && line.quantity > 0 && line.price > 0);
  const canonical = claim => JSON.stringify([...(claim || [])]
    .map(row => [Number(row.promotion), Number(row.variant), String(row.kind), money(cents(row.off)),
      row.free_quantity == null || row.free_quantity === '' ? null : qty(row.free_quantity),
      row.percent == null || row.percent === '' ? null : percentText(row.percent)])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : 1)));

  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const noContent = () => new Response(null, { status: 204 });

  // The list rows, as PromotionOutputSerializer sends them.
  const describe = row => {
    if (row.kind === 'gift') {
      const buy = label(row.buy_variant), gift = label(row.gift_variant);
      let text = row.buy_variant === row.gift_variant
        ? `${row.buy_quantity} + ${row.gift_quantity}: «${buy}» — har ${row.buy_quantity + row.gift_quantity} donadan ${row.gift_quantity} donasi sovg‘a`
        : `«${buy}» dan ${row.buy_quantity} dona olinsa, «${gift}» dan ${row.gift_quantity} dona sovg‘a`;
      if (row.times_per_receipt) text += `, bir chekda ${row.times_per_receipt} martagacha`;
      return text;
    }
    const scope = { all: 'hamma tovarlarga', category: 'kategoriyaga', products: 'tanlangan tovarlarga' }[row.scope];
    let text = `${percentText(row.percent)}% chegirma ${scope}`;
    if (row.min_total !== null) text += `, chek ${sumText(row.min_total)} so‘mdan oshsa`;
    return text;
  };
  const statusOf = row => {
    if (!row.is_active) return 'stopped';
    if (row.ends_on && row.ends_on < today) return 'ended';
    if (row.starts_on && row.starts_on > today) return 'scheduled';
    return 'running';
  };
  const STATUS = { running: 'Amalda', scheduled: 'Boshlanmagan', stopped: 'To‘xtatilgan', ended: 'Tugagan' };
  const stats = id => {
    let receipts = 0, off = 0, free = 0;
    for (const sale of qa.sales) {
      const item = (sale.promotion?.items || []).find(row => row.id === id);
      if (!item) continue;
      receipts += 1;
      off += cents(item.off);
      free += Number(item.free_quantity) || 0;
    }
    return { receipts, off: money(off), free_quantity: qty(free) };
  };
  const ref = id => (id ? { id, name: label(id) } : null);
  const listRow = row => {
    const state = statusOf(row);
    return {
      ...row,
      kind_display: row.kind === 'gift' ? 'N + M sovg‘a' : 'Foizli chegirma',
      status: state, status_display: STATUS[state], text: describe(row),
      buy_variant: ref(row.buy_variant), gift_variant: ref(row.gift_variant),
      category: row.category ? { id: row.category, name: categories.find(item => item.id === row.category)?.name || 'Kategoriya' } : null,
      variants: (row.variants || []).map(ref),
      stats: stats(row.id),
    };
  };

  const settings = () => ({
    sale_message_target: 'both', debt_message_target: 'both', can_manage: role === 'owner', owner_telegram_linked: false, telegram_group_set: false,
    max_discount_percent: '0.00', can_give_discount: true, discount_limit_percent: null,
    promotions_running: running(qa.rows).length,
  });

  // The sale: promotions as the till claimed them (checked again), then the cashier's discounts.
  const sell = body => {
    const lines = body.items.map(item => ({
      key: item.product_variant_id, label: label(item.product_variant_id),
      category: variants.find(row => row.id === item.product_variant_id)?.category ?? null,
      quantity: Number(item.quantity), price: Number(item.unit_price), request: item.discount || null,
    })).sort((a, b) => a.key - b.key);
    const result = plan(lines);
    const quote = quotePayload(result);
    if (canonical(quote.claim) !== canonical(body.promotions)) {
      return json({
        detail: 'Aksiyalar o‘zgardi: savat yangi aksiyalar bilan qayta hisoblandi. Summani tekshirib, qayta yuboring.',
        code: 'promotions_changed', promotions: quote,
      }, 409);
    }
    const known = qa.sales.find(sale => sale.idempotency_key === body.idempotency_key);
    if (known) return json([known], 201);
    const offs = new Map(quote.lines.map(line => [line.variant, cents(line.off)]));
    const byLine = new Map(quote.lines.map(line => [line.variant, line]));
    for (const line of lines) {
      line.gross = Math.round(line.quantity * line.price * 100);
      line.promoOff = offs.get(line.key) || 0;
      const base = line.gross - line.promoOff;
      line.lineOff = !line.request ? 0
        : line.request.kind === 'percent' ? Math.round(base * Number(line.request.value) / 100) : cents(line.request.value);
      line.total = base - line.lineOff;
    }
    const id = 801 + qa.sales.length;
    const total = lines.reduce((sum, line) => sum + line.total, 0);
    const promoOff = lines.reduce((sum, line) => sum + line.promoOff, 0);
    const linesOff = lines.reduce((sum, line) => sum + line.lineOff, 0);
    const before = lines.reduce((sum, line) => sum + line.gross, 0);
    const buyer = customers.find(row => row.id === Number(body.counterparty_id)) || null;
    const items = {};
    for (const effect of result.effects) {
      const item = items[effect.promotion] || (items[effect.promotion] = {
        id: effect.promotion, name: effect.name, kind: effect.kind, off: 0,
        free_quantity: effect.kind === 'gift' ? 0 : null, percent: effect.percent === undefined ? null : percentText(effect.percent),
      });
      item.off += effect.off;
      if (effect.free_quantity !== undefined) item.free_quantity += effect.free_quantity;
    }
    const sale = {
      id, receipt_number: `REC-${id}`, public_token: `${'P'.repeat(40)}${id}`, created_at: '2026-12-07T09:20:00Z',
      counterparty: buyer?.id ?? null, counterparty_name: buyer?.name ?? null, currency: 'UZS',
      payment_type: body.payment_type, payment_parts: { [body.payment_type]: money(total) },
      payment_type_display: { cash: 'Naqd', card: 'Karta', debt: 'Nasiya' }[body.payment_type] || 'Naqd',
      status: 'completed', total_amount: money(total), net_amount: money(total), subtotal_amount: money(total),
      tax_amount: '0.00', refunded_amount: '0.00', sold_by_name: role === 'owner' ? 'Sessiya Sinov' : 'Kassir Menejer',
      idempotency_key: body.idempotency_key, store_name: 'Birinchi do‘kon', store_address: 'Toshkent', store_phone: '+998901234567',
      promotion: promoOff > 0 ? {
        version: 1, amount: money(promoOff),
        items: Object.values(items).map(item => ({
          ...item, off: money(item.off), free_quantity: item.free_quantity === null ? null : qty(item.free_quantity),
        })),
      } : null,
      discount: linesOff > 0 ? {
        version: 1, kind: null, value: null, lines: money(linesOff), receipt: '0.00',
        amount: money(linesOff), total_before: money(before - promoOff),
      } : null,
      receipt_snapshot: {
        version: 1, document_parties: { version: 1, cashier_name: 'Sessiya Sinov', customer_name: buyer?.name ?? '', customer_phone: buyer?.phone_number ?? '', recipient_store_name: null },
        store_name: 'Birinchi do‘kon', seller_name: 'Sinov MChJ', seller_tax_identifier: '123456789', tax_regime: 'aos',
        is_vat_payer: false, vat_rate: '0', price_includes_vat: true, receipt_show_cashier: true, receipt_show_customer: true,
      },
      items: lines.map((line, index) => ({
        id: id * 10 + index, product_name: line.label, product_variant_name: 'Standart', unit: 'dona',
        quantity: line.quantity.toFixed(3), voided_quantity: '0.000', unit_price: money(cents(line.price)),
        total_price: money(line.total), tax_amount: '0.00',
        promotion: line.promoOff > 0 ? {
          version: 1, off: money(line.promoOff), amount: money(line.promoOff), items: (byLine.get(line.key)?.items || []),
        } : null,
        discount: line.lineOff > 0 ? {
          version: 1, kind: line.request?.kind ?? null, value: line.request ? Number(line.request.value).toFixed(2) : null,
          line: money(line.lineOff), receipt: '0.00', amount: money(line.lineOff),
        } : null,
      })),
    };
    keep('promotionsQA.sales', [...qa.sales, sale]);
    return json([sale], 201);
  };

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
      promotion_uzs: sum(sale => sale.promotion?.amount || 0), promotion_usd: '0.00',
    };
  };
  const report = () => {
    const totals = shiftTotals();
    const cash = money(cents('200000') + cents(totals.total_sale_cash_uzs));
    return {
      id: 9, date: today, closed_at: '2026-12-07T14:00:00Z', closed_by_name: 'Sessiya Sinov', tenant_name: 'Birinchi do‘kon',
      opening_cash_uzs: '200000.00', opening_cash_usd: '0.00', expected_cash_uzs: cash, expected_cash_usd: '0.00',
      actual_cash_uzs: cash, actual_cash_usd: '0.00', discrepancy_uzs: '0.00', discrepancy_usd: '0.00', incomes: [], expenses: [], ...totals,
    };
  };

  const saveRow = (body, current) => {
    const row = {
      ...(current || {
        id: Math.max(6, ...qa.rows.map(item => item.id)) + 1, created_at: '2026-12-07T10:00:00Z',
        buy_variant: null, buy_quantity: null, gift_variant: null, gift_quantity: null, times_per_receipt: null,
        percent: null, scope: 'all', category: null, variants: [], min_total: null,
      }),
      ...Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'id')),
      updated_at: '2026-12-07T10:00:00Z', updated_by_name: 'Sessiya Sinov',
    };
    if (body.percent != null) row.percent = Number(body.percent).toFixed(2);
    if (body.min_total != null) row.min_total = Number(body.min_total).toFixed(2);
    if (body.is_active === undefined && !current) row.is_active = true;
    keep('promotionsQA.rows', current ? qa.rows.map(item => (item.id === row.id ? row : item)) : [...qa.rows, row]);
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
    if (path === '/api/v1/sales/pos-promotions/') return json({ date: today, promotions: running(qa.rows).map(listRow) });
    if (path === '/api/v1/sales/pos-promotions/quote/') {
      if (url.searchParams.get('partner') === 'true') return json(quotePayload({ effects: [], hints: [] }));
      return json(quotePayload(plan(cartLines(url.searchParams.get('items')))));
    }
    if (path === '/api/v1/sales/promotions/') {
      if (method === 'POST') {
        if (role === 'cashier') return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
        return json(listRow(saveRow(body, null)), 201);
      }
      const wanted = url.searchParams.get('holat') || '';
      const query = (url.searchParams.get('q') || '').toLowerCase();
      const order = { running: 0, scheduled: 1, stopped: 2, ended: 3 };
      const rows = qa.rows.map(listRow)
        .filter(row => (!wanted || row.status === wanted) && (!query || row.name.toLowerCase().includes(query)))
        .sort((left, right) => order[left.status] - order[right.status] || right.id - left.id);
      return json(rows);
    }
    if ((match = path.match(/^\/api\/v1\/sales\/promotions\/(\d+)\/$/))) {
      const current = qa.rows.find(row => row.id === Number(match[1]));
      if (!current) return json({ detail: 'Topilmadi.' }, 404);
      if (method === 'PATCH') return json(listRow(saveRow(body, current)));
      if (method === 'DELETE') {
        if (stats(current.id).receipts) return json({ detail: 'Bu aksiya cheklarda ishlatilgan: uni o‘chirib bo‘lmaydi, to‘xtatib qo‘ying.' }, 400);
        keep('promotionsQA.rows', qa.rows.filter(row => row.id !== current.id));
        return noContent();
      }
      return json(listRow(current));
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
