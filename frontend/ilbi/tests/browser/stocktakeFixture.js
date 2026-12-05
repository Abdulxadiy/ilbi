// Synthetic stocktake ("inventarizatsiya") API for tests/stocktake.browser.mjs. Installed
// after installAuthFixture: it answers its own routes and hands the rest on. It follows the
// server's rules: counting changes no stock; a scan adds and a typed number replaces; a
// keyed count sent again is not added twice; the difference is taken against the stock at
// the moment of counting; a counter without inventory.view_stock never gets the system's
// figures; more corrections than the server writes at once go to a background worker.
// No real API is ever called.
export function installStocktakeFixture() {
  const counter = sessionStorage.getItem('stocktakeQA.role') === 'counter';
  if (counter) {
    // A cashier who may count but sees neither stock nor prices, and changes nothing.
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions: ['inventory.count_stock', 'catalog.view_product', 'catalog.view_category'] };
    Object.assign(window.authQA.user, { role: 'staff', first_name: 'Kassir', last_name: 'Sanovchi', tenants: [tenant], permissions: tenant.permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const me = counter ? 'Kassir Sanovchi' : 'Sessiya Sinov';
  // The signed-in user is 41 either way; the owner who opened the counts is 1 for a cashier.
  const meId = 41, ownerId = counter ? 1 : 41;
  const now = '2026-12-05T09:30:00Z';
  const categories = [
    { id: 1, name: 'Sut mahsulotlari', kod: '01', parent: null, currency: 'UZS', is_active: true },
    { id: 3, name: 'Qatiq va ayron', kod: '03', parent: 1, currency: 'UZS', is_active: true },
    { id: 2, name: 'Oziq-ovqat', kod: '02', parent: null, currency: 'UZS', is_active: true },
  ];
  const variants = [
    { id: 61, product: 61, product_name: 'Sut', name: '1 l', sku: 'SKU-61', barcode: '00061', unit: 'dona', currency: 'UZS', category: 1, price_recommended: '12000.00', active: true },
    { id: 62, product: 62, product_name: 'Qatiq', name: '0,5 l', sku: 'SKU-62', barcode: '00062', unit: 'dona', currency: 'UZS', category: 3, price_recommended: '8000.00', active: true },
    { id: 63, product: 63, product_name: 'Guruch', name: 'Lazer', sku: 'SKU-63', barcode: '00063', unit: 'kg', currency: 'UZS', category: 2, price_recommended: '18000.00', active: true },
    { id: 64, product: 64, product_name: 'Shakar', name: '', sku: 'SKU-64', barcode: '00064', unit: 'kg', currency: 'UZS', category: 2, price_recommended: '14000.00', active: true },
    { id: 65, product: 65, product_name: 'Eski choy', name: '', sku: 'SKU-65', barcode: '00065', unit: 'dona', currency: 'UZS', category: 2, price_recommended: '20000.00', active: false },
  ];
  const stock = { 61: 10, 62: 4, 63: 12.5, 64: 3, 65: 1 };
  const lastCost = { 61: '9000.00', 62: '6000.00', 63: '15000.00', 65: '15000.00' };
  const suppliers = [{ id: 3, name: 'Asl Ta’minot MCHJ', is_active: true }];
  const supplierGoods = { 3: [61, 62] };
  const qa = window.stocktakeQA = {
    requests: [], docs: new Map(), stock, counter, syncLimit: 300, dropNextCount: false, keys: new Map(), downloads: [],
    sell: (variantId, quantity) => { stock[variantId] -= quantity; },
  };
  let nextDocument = 1, nextLine = 500, nextNumber = 1;

  const money = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  const thousandths = value => Math.round(Number(value) * 1000);
  const quantity = value => (thousandths(value) / 1000).toFixed(3);
  const variantOf = id => variants.find(variant => variant.id === Number(id));
  const childrenOf = id => [id, ...categories.filter(category => category.parent === id).flatMap(category => childrenOf(category.id))];
  const inScope = (doc, variant) => {
    if (doc.scope_category) return childrenOf(doc.scope_category).includes(variant.category);
    if (doc.scope_supplier) return (supplierGoods[doc.scope_supplier] || []).includes(variant.id);
    return true;
  };
  const displayNumber = doc => `IN-${String(doc.number).padStart(5, '0')}`;
  const scopeLabel = doc => {
    if (doc.scope_category) return `Kategoriya: ${categories.find(category => category.id === doc.scope_category).name}`;
    if (doc.scope_supplier) return 'Bitta ta’minotchi tovarlari';
    return 'Barcha tovarlar';
  };
  const addDocument = fields => {
    const doc = {
      id: nextDocument++, number: nextNumber++, kind: 'stocktake', status: 'draft', note: '', scope_category: null, scope_supplier: null,
      created_by_name: 'Sessiya Sinov', created_at: now, completed_by_name: '', completed_at: null, cancelled_at: null,
      cancel_reason: '', completion_pending: false, completion_error: '', lines: [], ...fields,
    };
    qa.docs.set(doc.id, doc);
    return doc;
  };
  const addLine = (doc, variantId, counted, expected) => {
    const line = {
      id: nextLine++, position: doc.lines.length + 1, product_variant: variantId, quantity: quantity(counted),
      expected_quantity: quantity(expected), cost_price: null, note: '', counted_by: ownerId, counted_by_name: 'Sessiya Sinov',
      counted_at: now, movement: null,
    };
    doc.lines.push(line);
    return line;
  };
  // History: one stocktake finished last week (a shortage of milk, written at its batch cost).
  const finished = addDocument({ status: 'completed', completed_by_name: 'Sessiya Sinov', completed_at: '2026-11-28T18:00:00Z', created_at: '2026-11-28T15:00:00Z', note: 'Oylik' });
  Object.assign(addLine(finished, 61, 8, 10), { cost_price: '9000.00', movement: 1 });
  Object.assign(addLine(finished, 63, 12.5, 12.5), { cost_price: '15000.00' });
  if (counter) {
    // An open count the owner has started; the cashier joins it.
    const open = addDocument({ created_at: '2026-12-05T09:00:00Z', note: 'Yil yakuni' });
    addLine(open, 61, 10, 10);
  }

  const uncounted = doc => {
    const counted = new Set(doc.lines.map(line => line.product_variant));
    return variants.filter(variant => (stock[variant.id] || 0) > 0 && inScope(doc, variant) && !counted.has(variant.id));
  };
  const unitCost = (doc, line) => line.cost_price ?? (doc.status === 'draft' ? lastCost[line.product_variant] ?? null : null);
  const add = (totals, currency, amount) => { totals[currency] = money(Number(totals[currency] || 0) + amount); };
  const summaryOf = doc => {
    const draft = doc.status === 'draft';
    const summary = {
      counted_lines: doc.lines.length, shortage_lines: 0, surplus_lines: 0, equal_lines: 0, changed_lines: 0,
      uncounted_lines: draft ? uncounted(doc).length : 0, lines_without_cost: 0,
    };
    const sale = { shortage: {}, surplus: {} }, cost = { shortage: {}, surplus: {} };
    for (const line of doc.lines) {
      const variant = variantOf(line.product_variant);
      if (draft && thousandths(stock[line.product_variant] || 0) !== thousandths(line.expected_quantity)) summary.changed_lines += 1;
      const difference = (thousandths(line.quantity) - thousandths(line.expected_quantity)) / 1000;
      if (!difference) { summary.equal_lines += 1; continue; }
      const side = difference > 0 ? 'surplus' : 'shortage';
      summary[`${side}_lines`] += 1;
      add(sale[side], variant.currency, Math.abs(difference) * Number(variant.price_recommended));
      const unit = unitCost(doc, line);
      if (unit == null) summary.lines_without_cost += 1;
      else add(cost[side], variant.currency, Math.abs(difference) * Number(unit));
    }
    return { summary, sale, cost };
  };
  const netCost = cost => {
    const net = { ...cost.surplus };
    for (const [currency, amount] of Object.entries(cost.shortage)) net[currency] = money(Number(net[currency] || 0) - Number(amount));
    return net;
  };
  const listRow = doc => {
    const { cost } = summaryOf(doc);
    return {
      id: doc.id, kind: 'stocktake', kind_label: 'Inventarizatsiya', number: doc.number, display_number: displayNumber(doc),
      status: doc.status, status_label: doc.status, supplier: null, supplier_name: '', invoice_number: '', invoice_date: null,
      payment_due_on: null, note: doc.note, scope_category: doc.scope_category,
      scope_category_name: doc.scope_category ? categories.find(category => category.id === doc.scope_category).name : '',
      scope_supplier: doc.scope_supplier, scope_supplier_name: doc.scope_supplier ? suppliers.find(supplier => supplier.id === doc.scope_supplier).name : '',
      scope_label: scopeLabel(doc), lines_count: doc.lines.length, cost_totals: netCost(cost), payment_status: null, payment_overdue: false,
      paid_totals: null, created_by_name: doc.created_by_name, created_at: doc.created_at, completed_by_name: doc.completed_by_name,
      completed_at: doc.completed_at, cancelled_at: doc.cancelled_at, cancel_reason: doc.cancel_reason,
      completion_pending: doc.completion_pending, completion_error: doc.completion_error,
    };
  };
  const detail = doc => {
    const { summary, sale, cost } = summaryOf(doc);
    return {
      ...listRow(doc), lines: [], sale_totals: {}, expected_profit: null,
      stocktake: { ...summary, shortage_sale: sale.shortage, surplus_sale: sale.surplus },
      stocktake_cost: { shortage: cost.shortage, surplus: cost.surplus },
    };
  };
  const lineOut = (doc, line) => {
    const variant = variantOf(line.product_variant);
    const difference = (thousandths(line.quantity) - thousandths(line.expected_quantity)) / 1000;
    const unit = unitCost(doc, line);
    const out = {
      ...line, product_name: variant.product_name, variant_name: variant.name, sku: variant.sku, barcode: variant.barcode,
      unit: variant.unit, currency: variant.currency, category_name: categories.find(category => category.id === variant.category).name,
      difference: quantity(difference), sale_price: variant.price_recommended, difference_sale: money(difference * Number(variant.price_recommended)),
      cost_price: unit, difference_cost: unit == null ? null : money(difference * Number(unit)),
      stock_quantity: doc.status === 'draft' ? quantity(stock[line.product_variant] || 0) : null,
      stock_changed: doc.status === 'draft' && thousandths(stock[line.product_variant] || 0) !== thousandths(line.expected_quantity),
    };
    if (counter) for (const field of ['expected_quantity', 'difference', 'difference_sale', 'difference_cost', 'stock_quantity', 'stock_changed', 'cost_price']) delete out[field];
    return out;
  };
  const busy = doc => {
    if (doc.status !== 'draft') return 'Hujjat yakunlangan yoki bekor qilingan.';
    if (doc.completion_pending) return 'Inventarizatsiya yakunlanmoqda. Tugaguncha uni o‘zgartirib bo‘lmaydi; biroz kuting.';
    return '';
  };
  const count = (doc, variantId, value, mode) => {
    let line = doc.lines.find(item => item.product_variant === variantId);
    if (!line) line = addLine(doc, variantId, 0, stock[variantId] || 0);
    line.quantity = quantity(mode === 'add' ? Number(line.quantity) + Number(value) : Number(value));
    // The expected figure follows the stock at the moment of this count.
    line.expected_quantity = quantity(stock[variantId] || 0);
    Object.assign(line, { counted_by: meId, counted_by_name: me, counted_at: new Date().toISOString() });
    return line;
  };
  const finish = doc => {
    for (const line of doc.lines) {
      const difference = Number(line.quantity) - Number(line.expected_quantity);
      if (difference) { stock[line.product_variant] = Number(quantity((stock[line.product_variant] || 0) + difference)); line.movement = line.id; }
      line.cost_price = line.cost_price ?? lastCost[line.product_variant] ?? null;
    }
    Object.assign(doc, { status: 'completed', completion_pending: false, completed_by_name: 'Sessiya Sinov', completed_at: '2026-12-05T10:15:00Z' });
  };
  // The background worker finishes a queued completion when the test says so.
  qa.finishWorker = id => finish(qa.docs.get(id));

  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const sheet = name => new Response(new Blob([name]), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  const denied = () => json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const ours = path.startsWith('/api/v1/inventory/documents/') || path === '/api/v1/inventory/supplier-directory/'
      || path === '/api/v1/catalog/variants/' || path === '/api/v1/catalog/categories/';
    if (!ours) return previous(input, options);
    const isForm = options.body instanceof FormData;
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body, form: isForm ? Object.fromEntries([...options.body.entries()].map(([key, value]) => [key, typeof value === 'string' ? value : value.name])) : null });
    const params = url.searchParams;
    const page = Number(params.get('page')) || 1, size = Number(params.get('page_size')) || 20;
    const paged = rows => json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size) });

    if (path === '/api/v1/catalog/categories/') return json(categories);
    if (path === '/api/v1/inventory/supplier-directory/') return counter ? denied() : json(suppliers);
    if (path === '/api/v1/catalog/variants/') {
      const lookup = params.get('lookup'), search = (params.get('search') || '').toLowerCase();
      const active = variants.filter(variant => variant.active);
      const rows = lookup
        ? active.filter(variant => variant.barcode === lookup || variant.sku === lookup)
        : active.filter(variant => `${variant.product_name} ${variant.name} ${variant.sku} ${variant.barcode}`.toLowerCase().includes(search));
      // The catalog shows stock to anyone who may sell (as the server does); the stocktake page hides it.
      return paged(rows.map(variant => ({ ...variant, stock_quantity: quantity(stock[variant.id] || 0), expired_batches: [] })));
    }
    if (path === '/api/v1/inventory/documents/open-stocktakes/') {
      const rows = [...qa.docs.values()].filter(doc => doc.status === 'draft').sort((left, right) => right.id - left.id);
      return json(rows.map(doc => ({
        id: doc.id, number: doc.number, display_number: displayNumber(doc), note: doc.note, scope_label: scopeLabel(doc),
        lines_count: doc.lines.length, completion_pending: doc.completion_pending, created_by_name: doc.created_by_name,
        created_at: doc.created_at, updated_at: doc.created_at,
      })));
    }
    if (path === '/api/v1/inventory/documents/') {
      if (counter) return denied();
      if (method === 'POST') {
        const doc = addDocument({ note: body.note || '', scope_category: body.scope_category_id ?? null, scope_supplier: body.scope_supplier_id ?? null, created_at: '2026-12-05T09:40:00Z' });
        return json(detail(doc), 201);
      }
      const status = params.get('status');
      const kind = params.get('kind');
      const rows = [...qa.docs.values()].filter(doc => ['all', 'stocktake'].includes(kind) && (!status || status === 'all' || doc.status === status));
      return paged(rows.sort((left, right) => right.id - left.id).map(listRow));
    }
    const match = path.match(/^\/api\/v1\/inventory\/documents\/(\d+)\/(.*)$/);
    const doc = match && qa.docs.get(Number(match[1]));
    if (!doc) return json({ detail: 'Topilmadi.' }, 404);
    const rest = match[2];
    if (rest === '') return counter ? denied() : json(detail(doc));
    if (rest === 'counts/' && method === 'GET') {
      const difference = params.get('difference') || 'all';
      if (counter && difference !== 'all') return denied();
      const search = (params.get('search') || '').toLowerCase();
      let rows = doc.lines.filter(line => {
        const variant = variantOf(line.product_variant);
        return !search || `${variant.product_name} ${variant.name}`.toLowerCase().includes(search) || variant.sku === search || variant.barcode === search;
      });
      if (params.get('mine') === 'true') rows = rows.filter(line => line.counted_by === meId);
      const delta = line => thousandths(line.quantity) - thousandths(line.expected_quantity);
      if (difference === 'shortage') rows = rows.filter(line => delta(line) < 0);
      if (difference === 'surplus') rows = rows.filter(line => delta(line) > 0);
      if (difference === 'equal') rows = rows.filter(line => delta(line) === 0);
      if (difference === 'changed') rows = rows.filter(line => doc.status === 'draft' && thousandths(stock[line.product_variant] || 0) !== thousandths(line.expected_quantity));
      const ordering = params.get('ordering') || 'recent';
      const name = line => `${variantOf(line.product_variant).product_name} ${variantOf(line.product_variant).name}`;
      rows = [...rows].sort(ordering === 'name' ? (left, right) => name(left).localeCompare(name(right))
        : ordering === 'position' ? (left, right) => left.position - right.position
          : (left, right) => (right.counted_at.localeCompare(left.counted_at) || right.id - left.id));
      return paged(rows.map(line => lineOut(doc, line)));
    }
    if (rest === 'counts/' && method === 'POST') {
      const key = body.idempotency_key;
      const fingerprint = JSON.stringify({ ...body, idempotency_key: undefined });
      if (key && qa.keys.has(key)) {
        const saved = qa.keys.get(key);
        return saved.fingerprint === fingerprint ? json(saved.response) : json({ detail: 'Kalit boshqa amal uchun ishlatilgan.' }, 409);
      }
      const refusal = busy(doc);
      if (refusal) return json({ detail: refusal }, 400);
      const variant = body.barcode ? variants.find(item => item.barcode === body.barcode) : variantOf(body.product_variant_id);
      if (!variant) return json({ detail: 'Bu shtrix-kod bo‘yicha tovar topilmadi.', code: 'barcode_not_found' }, 404);
      const response = lineOut(doc, count(doc, variant.id, body.quantity, body.mode || 'set'));
      if (key) qa.keys.set(key, { fingerprint, response });
      if (qa.dropNextCount) {
        // The count is written, but the answer is lost on the way back.
        qa.dropNextCount = false;
        throw new TypeError('Synthetic lost answer');
      }
      return json(response);
    }
    const lineMatch = rest.match(/^counts\/(\d+)\/$/);
    if (lineMatch && method === 'DELETE') {
      const refusal = busy(doc);
      if (refusal) return json({ detail: refusal }, 400);
      const line = doc.lines.find(item => item.id === Number(lineMatch[1]));
      if (!line) return json({ detail: 'Qator topilmadi.' }, 404);
      if (counter && line.counted_by !== meId) return json({ detail: 'Faqat o‘zingiz sanagan qatorni olib tashlay olasiz.' }, 400);
      doc.lines = doc.lines.filter(item => item !== line);
      return new Response(null, { status: 204 });
    }
    if (rest === 'uncounted/') {
      const search = (params.get('search') || '').toLowerCase();
      const rows = uncounted(doc).filter(variant => !search || variant.product_name.toLowerCase().includes(search));
      return paged(rows.map(variant => {
        const row = {
          product_variant: variant.id, product_name: variant.product_name, variant_name: variant.name, sku: variant.sku,
          barcode: variant.barcode, unit: variant.unit, category_name: categories.find(category => category.id === variant.category).name,
          is_active: variant.active,
        };
        if (!counter) row.stock_quantity = quantity(stock[variant.id]);
        return row;
      }));
    }
    if (rest === 'uncounted/zero/') {
      if (counter) return denied();
      const rows = uncounted(doc);
      for (const variant of rows) Object.assign(count(doc, variant.id, 0, 'set'), { note: 'Sanalmagan, 0 deb yozildi' });
      return json({ added: rows.length });
    }
    if (rest === 'import/') {
      if (counter) return denied();
      const file = options.body.get('file'), mode = options.body.get('mode');
      const rows = (await file.text()).trim().split(/\r?\n/).slice(1).map(row => row.split(','));
      const problems = rows.map((row, index) => [row, index + 2]).filter(([row]) => !variants.some(variant => variant.barcode === row[0]) || !/^\d+([.,]\d+)?$/.test(row[1] || ''))
        .map(([row, number]) => ({ row: number, message: variants.some(variant => variant.barcode === row[0]) ? 'Sanalgan miqdor noto‘g‘ri.' : `Shtrix-kod topilmadi: ${row[0]}` }));
      if (problems.length) return json({ detail: `Faylda ${problems.length} ta xato bor; hech narsa yozilmadi.`, rows: problems }, 400);
      let added = 0, updated = 0;
      for (const [barcode, value] of rows) {
        const variant = variants.find(item => item.barcode === barcode);
        if (doc.lines.some(line => line.product_variant === variant.id)) updated += 1; else added += 1;
        count(doc, variant.id, value.replace(',', '.'), mode);
      }
      return json({ added, updated });
    }
    if (rest === 'count-template/') { qa.downloads.push('template'); return sheet('sanash-shabloni'); }
    if (rest === 'export/') { if (counter) return denied(); qa.downloads.push('export'); return sheet('dalolatnoma'); }
    if (rest === 'complete/') {
      if (counter) return denied();
      const refusal = busy(doc);
      if (refusal) return json({ detail: refusal }, 400);
      const { summary } = summaryOf(doc);
      if (summary.shortage_lines + summary.surplus_lines > qa.syncLimit) {
        Object.assign(doc, { completion_pending: true, completion_error: '' });
        return json(detail(doc), 202);
      }
      finish(doc);
      return json(detail(doc));
    }
    if (rest === 'cancel/') {
      if (counter) return denied();
      const refusal = busy(doc);
      if (refusal) return json({ detail: refusal }, 400);
      Object.assign(doc, { status: 'cancelled', cancel_reason: body.reason || '', cancelled_at: '2026-12-05T10:20:00Z' });
      return json(detail(doc));
    }
    return json({ detail: 'Topilmadi.' }, 404);
  };
}
