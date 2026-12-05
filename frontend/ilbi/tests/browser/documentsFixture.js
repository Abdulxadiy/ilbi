// Synthetic warehouse-document and supplier API for tests/warehouseDocuments.browser.mjs.
// Installed after installAuthFixture: it answers its own routes and hands the rest on.
// Like the server, it hides purchase prices and suppliers from a user without those rights,
// and it keeps a saved price that a re-save does not send. No real API is ever called.
export function installDocumentsFixture() {
  const clerk = sessionStorage.getItem('documentsQA.clerk') === '1';
  if (clerk) {
    // A shop clerk who may receive goods but sees neither purchase prices nor suppliers.
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions: ['inventory.add_stock_intake', 'inventory.view_stock'] };
    Object.assign(window.authQA.user, { role: 'staff', tenants: [tenant], permissions: tenant.permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const showCost = !clerk;
  const showSupplier = !clerk;
  const now = '2026-12-05T09:30:00Z';
  const variants = [
    { id: 51, product: 51, product_name: 'Qoralama mahsuloti', name: 'Standart', sku: 'SKU-51', barcode: '00051', unit: 'dona', currency: 'UZS', stock_quantity: '4.000', price_recommended: '10000.00', expired_batches: [] },
    { id: 52, product: 52, product_name: 'Guruch', name: 'Lazer', sku: 'SKU-52', barcode: '00052', unit: 'kg', currency: 'UZS', stock_quantity: '12.500', price_recommended: '18000.00', expired_batches: [] },
    { id: 53, product: 53, product_name: 'Guruch', name: 'Devzira', sku: 'SKU-53', barcode: '00053', unit: 'kg', currency: 'UZS', stock_quantity: '0.000', price_recommended: '26000.00', expired_batches: [] },
  ];
  const lastCost = { 51: '5000.00', 52: '15000.00' };
  const suppliers = [{ id: 3, name: 'Asl Ta’minot MCHJ', phone_number: '+998 90 123 45 67', director_phone: '', accountant_phone: '', tax_id: '301234567', legal_name: '', legal_address: '', note: '', is_active: true, created_at: now }];
  const kinds = { intake: ['KR', 'Kirim'], supplier_return: ['QT', 'Ta’minotchiga qaytarish'], write_off: ['HC', 'Hisobdan chiqarish'] };
  const money = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  const variantOf = id => variants.find(variant => variant.id === Number(id));
  const qa = window.documentsQA = { requests: [], docs: new Map(), suppliers, clerk, historyNames: ['Eski Ta’minot', 'Bozor Ulgurji'] };
  let nextDocument = 1, nextLine = 100, nextSupplier = 4;

  const makeLine = (input, kind, keep) => {
    const variant = variantOf(input.product_variant_id);
    const cost = kind === 'intake'
      ? ('cost_price' in input ? input.cost_price : keep?.cost_price ?? null)
      : keep?.cost_price ?? null;
    return {
      id: keep?.id ?? nextLine++, product_variant: variant.id, product_name: variant.product_name, variant_name: variant.name,
      sku: variant.sku, barcode: variant.barcode, unit: variant.unit, currency: variant.currency,
      quantity: Number(input.quantity).toFixed(3), cost_price: cost == null ? null : money(cost),
      sale_price: variant.price_recommended, batch: input.batch_id ?? null, batch_code: input.batch_code || '',
      expires_on: input.expires_on || null, reason: input.reason || '', note: input.note || '', movement: null,
    };
  };
  const addDocument = (fields, lines) => {
    const row = {
      id: nextDocument++, status: 'draft', supplier: null, invoice_number: '', invoice_date: null, note: '',
      created_by_name: 'Sessiya Sinov', created_at: now, completed_by_name: '', completed_at: null,
      cancelled_by_name: '', cancel_reason: '', ...fields,
    };
    row.lines = lines.map(line => makeLine(line, row.kind));
    qa.docs.set(row.id, row);
    return row;
  };
  // Seeds: a completed intake, a write-off draft and an intake draft with a saved price.
  addDocument({ kind: 'intake', number: 1, status: 'completed', supplier: 3, invoice_number: 'F-12', completed_by_name: 'Sessiya Sinov', completed_at: now }, [{ product_variant_id: 51, quantity: '150', cost_price: '10000' }]);
  addDocument({ kind: 'write_off', number: 1 }, [{ product_variant_id: 52, quantity: '2.5', reason: 'damaged' }]);
  nextDocument = 5;
  addDocument({ kind: 'intake', number: 2, invoice_number: 'F-30' }, [{ product_variant_id: 51, quantity: '2', cost_price: '5000' }]);

  const unitCost = (line, kind) => line.cost_price ?? (kind === 'intake' ? null : lastCost[line.product_variant] ?? null);
  const costTotals = row => row.lines.reduce((totals, line) => {
    const cost = unitCost(line, row.kind);
    if (cost != null) totals[line.currency] = money(Number(totals[line.currency] || 0) + Number(line.quantity) * Number(cost));
    return totals;
  }, {});
  const supplierName = row => suppliers.find(supplier => supplier.id === row.supplier)?.name || '';
  const listRow = row => {
    const out = {
      id: row.id, kind: row.kind, kind_label: kinds[row.kind][1], status: row.status, number: row.number,
      display_number: `${kinds[row.kind][0]}-${String(row.number).padStart(5, '0')}`,
      supplier: row.supplier, supplier_name: supplierName(row), invoice_number: row.invoice_number, invoice_date: row.invoice_date,
      note: row.note, lines_count: row.lines.length, cost_totals: costTotals(row),
      created_by_name: row.created_by_name, created_at: row.created_at, completed_by_name: row.completed_by_name, completed_at: row.completed_at,
    };
    if (!showCost) delete out.cost_totals;
    if (!showSupplier) { delete out.supplier; delete out.supplier_name; }
    return out;
  };
  const detail = row => {
    const out = {
      ...listRow(row), cancelled_by_name: row.cancelled_by_name, cancel_reason: row.cancel_reason,
      supplier_tax_id: suppliers.find(supplier => supplier.id === row.supplier)?.tax_id || '',
      sale_totals: {}, expected_profit: null,
      lines: row.lines.map(line => {
        const cost = unitCost(line, row.kind);
        const shown = {
          ...line, cost_price: cost, cost_total: cost == null ? null : money(Number(line.quantity) * Number(cost)),
          batch_label: line.batch ? `P-${line.batch}` : '', reason_label: line.reason ? 'Buzilgan, singan' : '',
          stock_quantity: row.status === 'draft' ? variantOf(line.product_variant).stock_quantity : null,
        };
        if (!showCost) { delete shown.cost_price; delete shown.cost_total; }
        return shown;
      }),
    };
    if (!showCost) delete out.expected_profit;
    if (!showSupplier) delete out.supplier_tax_id;
    return out;
  };

  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const ours = path.startsWith('/api/v1/inventory/documents/') || path.startsWith('/api/v1/inventory/supplier-directory/')
      || path === '/api/v1/catalog/variants/' || /^\/api\/v1\/inventory\/stock\/\d+\/$/.test(path)
      || (path === '/api/v1/inventory/batches/' && url.searchParams.has('product_variant_id'));
    if (!ours) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const params = url.searchParams;
    const page = Number(params.get('page')), size = Number(params.get('page_size')) || 20;
    const paged = rows => json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size) });

    if (path === '/api/v1/catalog/variants/') {
      // A slow network lets two scans overlap, as a fast scanner does on a slow line.
      if (qa.lookupDelay) await new Promise(resolve => setTimeout(resolve, qa.lookupDelay));
      const lookup = params.get('lookup'), search = (params.get('search') || '').toLowerCase();
      const rows = lookup
        ? variants.filter(variant => variant.barcode === lookup || variant.sku === lookup)
        : variants.filter(variant => `${variant.product_name} ${variant.name} ${variant.sku} ${variant.barcode}`.toLowerCase().includes(search));
      return paged(rows);
    }
    const stock = path.match(/^\/api\/v1\/inventory\/stock\/(\d+)\/$/);
    if (stock) {
      const id = Number(stock[1]);
      const row = { product_variant: id, quantity: variantOf(id).stock_quantity, last_cost_price: lastCost[id] ?? null };
      if (!showCost) delete row.last_cost_price;
      return json(row);
    }
    if (path === '/api/v1/inventory/batches/') return json([{ id: 9, batch_code: 'P-9', expires_on: '2027-03-01', quantity: '3.000', unit: 'dona' }]);

    if (path.startsWith('/api/v1/inventory/supplier-directory/')) {
      if (!showSupplier) return json({ detail: 'Ruxsat yo‘q.', code: 'permission_denied' }, 403);
      if (path === '/api/v1/inventory/supplier-directory/history/') {
        if (method === 'GET') return json({ names: qa.historyNames });
        const created = qa.historyNames.map(name => ({ id: nextSupplier++, name, phone_number: '', director_phone: '', accountant_phone: '', tax_id: '', legal_name: '', legal_address: '', note: '', is_active: true, created_at: now }));
        suppliers.push(...created);
        qa.historyNames = [];
        return json({ created: created.length });
      }
      const card = path.match(/^\/api\/v1\/inventory\/supplier-directory\/(\d+)\/(active\/)?$/);
      if (card) {
        const supplier = suppliers.find(item => item.id === Number(card[1]));
        if (card[2]) supplier.is_active = body.is_active;
        else if (method === 'PATCH') Object.assign(supplier, body);
        return json(supplier);
      }
      if (method === 'GET') {
        const active = params.get('active') || 'true', search = (params.get('search') || '').toLowerCase();
        const rows = suppliers
          .filter(supplier => (active === 'all' || String(supplier.is_active) === active)
            && `${supplier.name} ${supplier.legal_name} ${supplier.tax_id} ${supplier.phone_number}`.toLowerCase().includes(search))
          .sort((a, b) => a.name.localeCompare(b.name));
        return page ? paged(rows) : json(rows);
      }
      if (method === 'POST' && path === '/api/v1/inventory/supplier-directory/') {
        if (body.tax_id && !/^(\d{9}|\d{14})$/.test(body.tax_id)) {
          return json({ tax_id: ['STIR 9 xonali, JSHSHIR 14 xonali raqam bo‘ladi.'], detail: 'Ma’lumotlarni tekshiring.', code: 'validation_error' }, 400);
        }
        const supplier = { id: nextSupplier++, director_phone: '', accountant_phone: '', legal_name: '', legal_address: '', note: '', is_active: true, created_at: now, ...body };
        suppliers.push(supplier);
        return json(supplier, 201);
      }
    }

    if (path === '/api/v1/inventory/documents/') {
      if (method === 'GET') {
        if (!page) return json({ detail: 'Ro‘yxat juda katta.', code: 'pagination_required' }, 400);
        const kind = params.get('kind'), state = params.get('status');
        const rows = [...qa.docs.values()]
          .filter(row => (!kind || kind === 'all' || row.kind === kind) && (!state || state === 'all' || row.status === state))
          .sort((a, b) => b.id - a.id);
        return paged(rows.map(listRow));
      }
      const number = Math.max(0, ...[...qa.docs.values()].filter(row => row.kind === body.kind).map(row => row.number)) + 1;
      const { lines, kind, supplier_id: supplier = null, invoice_number = '', invoice_date = null, note = '' } = body;
      return json(detail(addDocument({ kind, number, supplier, invoice_number, invoice_date, note }, lines)), 201);
    }
    const match = path.match(/^\/api\/v1\/inventory\/documents\/(\d+)\/(complete\/|cancel\/|export\/)?$/);
    const row = match && qa.docs.get(Number(match[1]));
    if (!row) return json({ detail: 'Topilmadi.', code: 'not_found' }, 404);
    if (!match[2] && method === 'GET') return json(detail(row));
    if (row.status !== 'draft') return json({ detail: 'Yakunlangan hujjat o‘zgarmaydi.', code: 'validation_error' }, 400);
    if (!match[2] && method === 'PATCH') {
      // Like the server: a line that comes back with its id, the same product and no
      // cost_price keeps the price saved before.
      const old = new Map(row.lines.map(line => [line.id, line]));
      const keep = line => (line.id && old.get(line.id)?.product_variant === Number(line.product_variant_id) ? old.get(line.id) : null);
      if (body.lines) row.lines = body.lines.map(line => makeLine(line, row.kind, keep(line)));
      for (const name of ['invoice_number', 'invoice_date', 'note']) if (name in body) row[name] = body[name];
      if ('supplier_id' in body) row.supplier = body.supplier_id;
      return json(detail(row));
    }
    if (match[2] === 'complete/') {
      Object.assign(row, { status: 'completed', completed_by_name: 'Sessiya Sinov', completed_at: '2026-12-05T09:45:00Z' });
      row.lines.forEach((line, index) => { line.movement = 700 + index; });
      return json(detail(row));
    }
    if (match[2] === 'cancel/') {
      Object.assign(row, { status: 'cancelled', cancelled_by_name: 'Sessiya Sinov', cancel_reason: body.reason || '' });
      return json(detail(row));
    }
    return json({ detail: 'Kutilmagan so‘rov.', code: 'unexpected' }, 400);
  };
}
