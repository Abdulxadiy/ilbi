// Synthetic warehouse-document and supplier API for tests/warehouseDocuments.browser.mjs.
// Installed after installAuthFixture: it answers its own routes and hands the rest on.
// Like the server, it hides purchase prices and suppliers from a user without those rights,
// and it keeps a saved price that a re-save does not send. A supplier ledger follows the
// server's rules: completed intakes raise the debt, payments lower it, a payment named for
// a document pays it first and the rest pays the oldest debt. Intake lines may carry new sale
// prices: like the server, only someone with "Mahsulotni tahrirlash" may send them, a line sent
// without them keeps its own, and completing the intake sets them on the product. No real API
// is ever called.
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
  // Today's date (UTC), so the "7 kun" filter and other day ranges always hold the documents.
  const day = new Date().toISOString().slice(0, 10);
  const now = `${day}T09:30:00Z`;
  const variants = [
    { id: 51, product: 51, product_name: 'Qoralama mahsuloti', name: 'Standart', sku: 'SKU-51', barcode: '00051', unit: 'dona', currency: 'UZS', stock_quantity: '4.000', price_recommended: '10000.00', price_min: '9000.00', price_partner: '8500.00', expired_batches: [] },
    { id: 52, product: 52, product_name: 'Guruch', name: 'Lazer', sku: 'SKU-52', barcode: '00052', unit: 'kg', currency: 'UZS', stock_quantity: '12.500', price_recommended: '18000.00', price_min: '17000.00', price_partner: '16500.00', expired_batches: [] },
    { id: 53, product: 53, product_name: 'Guruch', name: 'Devzira', sku: 'SKU-53', barcode: '00053', unit: 'kg', currency: 'UZS', stock_quantity: '0.000', price_recommended: '26000.00', price_min: '25000.00', price_partner: '24000.00', expired_batches: [] },
  ];
  const lastCost = { 51: '5000.00', 52: '15000.00' };
  const suppliers = [{ id: 3, name: 'Asl Ta’minot MCHJ', phone_number: '+998 90 123 45 67', director_phone: '', accountant_phone: '', tax_id: '301234567', legal_name: '', legal_address: '', note: '', is_active: true, created_at: now }];
  const kinds = { intake: ['KR', 'Kirim'], supplier_return: ['QT', 'Ta’minotchiga qaytarish'], write_off: ['HC', 'Hisobdan chiqarish'] };
  const money = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  const variantOf = id => variants.find(variant => variant.id === Number(id));
  const canPrice = !clerk;
  const PRICE_FIELDS = ['price_recommended', 'price_min', 'price_partner'];
  const qa = window.documentsQA = { requests: [], docs: new Map(), suppliers, clerk, variants, historyNames: ['Eski Ta’minot', 'Bozor Ulgurji'], ledger: [], dropNextPayment: false };
  let nextDocument = 1, nextLine = 100, nextSupplier = 4, nextEntry = 900;
  const today = new Date().toISOString().slice(0, 10);

  const makeLine = (input, kind, keep) => {
    const variant = variantOf(input.product_variant_id);
    const cost = kind === 'intake'
      ? ('cost_price' in input ? input.cost_price : keep?.cost_price ?? null)
      : keep?.cost_price ?? null;
    // A line sent without a new price keeps its own (a clerk's re-save sends none).
    const newPrice = field => {
      const value = `new_${field}` in input ? input[`new_${field}`] : keep?.[`new_${field}`] ?? null;
      return value == null ? null : (Math.round(Number(value) * 100) / 100).toFixed(2);
    };
    return {
      new_price_recommended: newPrice('price_recommended'), new_price_min: newPrice('price_min'), new_price_partner: newPrice('price_partner'),
      id: keep?.id ?? nextLine++, product_variant: variant.id, product_name: variant.product_name, variant_name: variant.name,
      sku: variant.sku, barcode: variant.barcode, unit: variant.unit, currency: variant.currency,
      quantity: Number(input.quantity).toFixed(3), cost_price: cost == null ? null : money(cost),
      sale_price: null, batch: input.batch_id ?? null, batch_code: input.batch_code || '',
      expires_on: input.expires_on || null, reason: input.reason || '', note: input.note || '', movement: null,
    };
  };
  const addDocument = (fields, lines) => {
    const row = {
      id: nextDocument++, status: 'draft', supplier: null, invoice_number: '', invoice_date: null, payment_due_on: null, note: '',
      payment_terms: '', payment_method: '', paid_now_amount: null, paid_now_currency: '',
      created_by_name: 'Sessiya Sinov', created_at: now, completed_by_name: '', completed_at: null,
      cancelled_by_name: '', cancel_reason: '', ...fields,
    };
    row.lines = lines.map(line => makeLine(line, row.kind));
    qa.docs.set(row.id, row);
    return row;
  };
  // Seeds: a completed intake, a write-off draft and an intake draft with a saved price.
  addDocument({ kind: 'intake', number: 1, status: 'completed', supplier: 3, invoice_number: 'F-12', payment_due_on: '2026-11-20', completed_by_name: 'Sessiya Sinov', completed_at: now }, [{ product_variant_id: 51, quantity: '150', cost_price: '10000' }]);
  addDocument({ kind: 'write_off', number: 1 }, [{ product_variant_id: 52, quantity: '2.5', reason: 'damaged' }]);
  nextDocument = 5;
  addDocument({ kind: 'intake', number: 2, invoice_number: 'F-30' }, [{ product_variant_id: 51, quantity: '2', cost_price: '5000', new_price_recommended: '11000' }]);

  const unitCost = (line, kind) => line.cost_price ?? (kind === 'intake' ? null : lastCost[line.product_variant] ?? null);
  const costTotals = row => row.lines.reduce((totals, line) => {
    const cost = unitCost(line, row.kind);
    if (cost != null) totals[line.currency] = money(Number(totals[line.currency] || 0) + Number(line.quantity) * Number(cost));
    return totals;
  }, {});
  const supplierName = row => suppliers.find(supplier => supplier.id === row.supplier)?.name || '';
  const displayNumber = row => `${kinds[row.kind][0]}-${String(row.number).padStart(5, '0')}`;
  const cents = value => Math.round(Number(value) * 100);
  const addEntry = fields => {
    const entry = { id: nextEntry++, method: '', document: null, note: '', occurred_at: `${day}T10:00:00Z`, created_by_name: 'Sessiya Sinov', ...fields };
    qa.ledger.push(entry);
    return entry;
  };
  const recordDocument = row => {
    if (row.kind !== 'intake' || !row.supplier) return;
    for (const [currency, amount] of Object.entries(costTotals(row))) {
      addEntry({ supplier: row.supplier, kind: 'intake', currency, amount, document: row.id, occurred_at: row.completed_at });
    }
  };
  const balancesOf = supplierId => {
    const totals = {};
    for (const entry of qa.ledger.filter(item => item.supplier === supplierId)) totals[entry.currency] = (totals[entry.currency] || 0) + cents(entry.amount);
    return Object.fromEntries(Object.entries(totals).filter(([, value]) => value).map(([currency, value]) => [currency, (value / 100).toFixed(2)]));
  };
  // The server's document_payments(): named payments first, every other credit to the oldest debt.
  const payments = () => {
    const result = {};
    const groups = new Map();
    for (const entry of qa.ledger) {
      const key = `${entry.supplier}:${entry.currency}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    for (const entries of groups.values()) {
      const debits = entries.filter(entry => cents(entry.amount) > 0);
      const left = new Map(debits.map(entry => [entry.id, cents(entry.amount)]));
      let pool = 0;
      for (const entry of entries.filter(item => cents(item.amount) < 0)) {
        let credit = -cents(entry.amount);
        const target = entry.kind === 'payment' && debits.find(debit => debit.kind === 'intake' && debit.document === entry.document);
        if (target && entry.document) { const used = Math.min(credit, left.get(target.id)); left.set(target.id, left.get(target.id) - used); credit -= used; }
        pool += credit;
      }
      for (const debit of debits) { const used = Math.min(pool, left.get(debit.id)); left.set(debit.id, left.get(debit.id) - used); pool -= used; }
      for (const debit of debits.filter(item => item.kind === 'intake')) {
        const info = result[debit.document] ||= { amounts: {}, paid: {} };
        info.amounts[debit.currency] = cents(debit.amount);
        info.paid[debit.currency] = cents(debit.amount) - left.get(debit.id);
      }
    }
    for (const info of Object.values(result)) {
      const currencies = Object.keys(info.amounts);
      info.status = currencies.every(currency => info.paid[currency] >= info.amounts[currency]) ? 'paid'
        : currencies.some(currency => info.paid[currency] > 0) ? 'partial' : 'unpaid';
    }
    return result;
  };
  const card = supplier => (showCost ? { ...supplier, balances: balancesOf(supplier.id) } : supplier);
  const entryOut = entry => ({
    ...entry,
    kind_label: { intake: 'Kirim hujjati', payment: 'Ta’minotchiga to‘lov', refund: 'Ta’minotchi pul qaytardi', opening: 'Boshlang‘ich qoldiq', correction: 'Tuzatish' }[entry.kind],
    method_label: { cash: 'Kassadan naqd', card: 'Karta', bank: 'Bank o‘tkazmasi', other: 'Boshqa' }[entry.method] || '',
    document_number: entry.document ? displayNumber(qa.docs.get(entry.document)) : '',
  });
  const listRow = row => {
    const info = payments()[row.id];
    const out = {
      id: row.id, kind: row.kind, kind_label: kinds[row.kind][1], status: row.status, number: row.number,
      display_number: displayNumber(row),
      supplier: row.supplier, supplier_name: supplierName(row), invoice_number: row.invoice_number, invoice_date: row.invoice_date,
      payment_due_on: row.payment_due_on, payment_terms: row.payment_terms, payment_method: row.payment_method,
      paid_now_amount: row.paid_now_amount, paid_now_currency: row.paid_now_currency, note: row.note, lines_count: row.lines.length, cost_totals: costTotals(row),
      payment_status: info?.status ?? null,
      payment_overdue: Boolean(info && info.status !== 'paid' && row.payment_due_on && row.payment_due_on < today),
      paid_totals: info ? Object.fromEntries(Object.entries(info.paid).map(([currency, value]) => [currency, (value / 100).toFixed(2)])) : null,
      created_by_name: row.created_by_name, created_at: row.created_at, completed_by_name: row.completed_by_name, completed_at: row.completed_at,
    };
    if (!showCost) { delete out.cost_totals; delete out.paid_totals; delete out.paid_now_amount; delete out.paid_now_currency; }
    if (!showSupplier) { delete out.payment_terms; delete out.payment_method; delete out.supplier; delete out.supplier_name; delete out.payment_status; delete out.payment_overdue; }
    return out;
  };
  const detail = row => {
    const out = {
      ...listRow(row), cancelled_by_name: row.cancelled_by_name, cancel_reason: row.cancel_reason,
      supplier_tax_id: suppliers.find(supplier => supplier.id === row.supplier)?.tax_id || '',
      sale_totals: {}, expected_profit: null,
      lines: row.lines.map(line => {
        const cost = unitCost(line, row.kind);
        const variant = variantOf(line.product_variant);
        const shown = {
          ...line, cost_price: cost, cost_total: cost == null ? null : money(Number(line.quantity) * Number(cost)),
          sale_price: line.new_price_recommended ?? variant.price_recommended,
          current_price_recommended: variant.price_recommended, current_price_min: variant.price_min, current_price_partner: variant.price_partner,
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

  recordDocument(qa.docs.get(1));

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
      if (path === '/api/v1/inventory/supplier-directory/export/') {
        if (!showCost) return json({ detail: 'Ruxsat yo‘q.', code: 'permission_denied' }, 403);
        return new Response(new Blob(['hisob-kitob']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
      }
      if (path === '/api/v1/inventory/supplier-directory/summary/') {
        const owed = {}, advance = {}, overdue = {};
        let suppliersOwed = 0, suppliersAdvance = 0, overdueDocuments = 0;
        for (const supplier of suppliers) {
          const balances = balancesOf(supplier.id);
          if (Object.values(balances).some(value => cents(value) > 0)) suppliersOwed += 1;
          if (Object.values(balances).some(value => cents(value) < 0)) suppliersAdvance += 1;
          for (const [currency, value] of Object.entries(balances)) {
            const target = cents(value) > 0 ? owed : advance;
            target[currency] = ((cents(target[currency] || 0) + Math.abs(cents(value))) / 100).toFixed(2);
          }
        }
        for (const [id, info] of Object.entries(payments())) {
          const row = qa.docs.get(Number(id));
          if (info.status === 'paid' || !row.payment_due_on || row.payment_due_on >= today) continue;
          overdueDocuments += 1;
          for (const currency of Object.keys(info.amounts)) {
            overdue[currency] = ((cents(overdue[currency] || 0) + info.amounts[currency] - info.paid[currency]) / 100).toFixed(2);
          }
        }
        return json({ owed, advance, suppliers_owed: suppliersOwed, suppliers_advance: suppliersAdvance, overdue, overdue_documents: overdueDocuments });
      }
      const ledger = path.match(/^\/api\/v1\/inventory\/supplier-directory\/(\d+)\/(ledger\/|ledger\/export\/|payments\/|corrections\/)$/);
      if (ledger) {
        const supplier = suppliers.find(item => item.id === Number(ledger[1]));
        if (!showCost) return json({ detail: 'Ruxsat yo‘q.', code: 'permission_denied' }, 403);
        if (ledger[2] === 'ledger/export/') {
          return new Response(new Blob(['akt-sverka']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
        }
        if (ledger[2] === 'ledger/') {
          const running = {}, increase = {}, decrease = {};
          const rows = qa.ledger.filter(entry => entry.supplier === supplier.id).map(entry => {
            running[entry.currency] = (running[entry.currency] || 0) + cents(entry.amount);
            const target = cents(entry.amount) > 0 ? increase : decrease;
            target[entry.currency] = ((cents(target[entry.currency] || 0) + Math.abs(cents(entry.amount))) / 100).toFixed(2);
            return { ...entryOut(entry), balance_after: (running[entry.currency] / 100).toFixed(2) };
          });
          const closing = Object.fromEntries(Object.entries(running).map(([currency, value]) => [currency, (value / 100).toFixed(2)]));
          return json({ supplier: card(supplier), date_from: params.get('date_from') || null, date_to: params.get('date_to') || null, opening: {}, increase, decrease, closing, rows });
        }
        const replay = qa.ledger.find(entry => body.idempotency_key && entry.key === body.idempotency_key);
        if (replay) return json({ ...entryOut(replay), balances: balancesOf(supplier.id) }, 201);
        if (ledger[2] === 'corrections/') {
          if (!window.authQA.user.tenants?.[0]?.is_owner && window.authQA.user.role !== 'owner') return json({ detail: 'Faqat do‘kon egasi.', code: 'permission_denied' }, 403);
          if ((body.note || '').trim().length < 3) return json({ note: ['Tuzatish sababini yozing.'], detail: 'Tekshiring.', code: 'validation_error' }, 400);
          const entry = addEntry({ supplier: supplier.id, kind: body.kind, currency: body.currency, amount: body.amount, note: body.note, key: body.idempotency_key });
          return json({ ...entryOut(entry), balances: balancesOf(supplier.id) }, 201);
        }
        if (!(Number(body.amount) > 0)) return json({ amount: ['Summa musbat bo‘lsin.'], detail: 'Tekshiring.', code: 'validation_error' }, 400);
        const signed = body.direction === 'refund' ? Number(body.amount).toFixed(2) : (-Number(body.amount)).toFixed(2);
        const entry = addEntry({ supplier: supplier.id, kind: body.direction === 'refund' ? 'refund' : 'payment', currency: body.currency, amount: signed, method: body.method, document: body.document_id ?? null, note: body.note || '', key: body.idempotency_key });
        if (qa.dropNextPayment) {
          // The payment is written, but the answer is lost on the way back.
          qa.dropNextPayment = false;
          throw new TypeError('Failed to fetch');
        }
        return json({ ...entryOut(entry), balances: balancesOf(supplier.id) }, 201);
      }
      const cardPath = path.match(/^\/api\/v1\/inventory\/supplier-directory\/(\d+)\/(active\/)?$/);
      if (cardPath) {
        const supplier = suppliers.find(item => item.id === Number(cardPath[1]));
        if (cardPath[2]) supplier.is_active = body.is_active;
        else if (method === 'PATCH') Object.assign(supplier, body);
        return json(card(supplier));
      }
      if (method === 'GET') {
        const active = params.get('active') || 'true', search = (params.get('search') || '').toLowerCase();
        const balance = params.get('balance') || 'all';
        const sign = { owed: 1, advance: -1 }[balance] || 0;
        const rows = suppliers
          .filter(supplier => (active === 'all' || String(supplier.is_active) === active)
            && `${supplier.name} ${supplier.legal_name} ${supplier.tax_id} ${supplier.phone_number}`.toLowerCase().includes(search)
            && (balance === 'all' || (balance === 'overdue' ? [...qa.docs.values()].some(row => row.supplier === supplier.id && listRow(row).payment_overdue) : false) || Object.values(balancesOf(supplier.id)).some(value => sign * cents(value) > 0)))
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(card);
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

    if (path === '/api/v1/inventory/documents/export/') {
      return new Response(new Blob(['hujjatlar']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    // Like the server: new sale prices need "Mahsulotni tahrirlash"; without it a null is dropped
    // (the saved price stays) and a price is refused. Only an intake carries them, one per product.
    if (body?.lines && (method === 'POST' || method === 'PATCH')) {
      const keys = PRICE_FIELDS.map(field => `new_${field}`);
      if (!canPrice) {
        if (body.lines.some(line => keys.some(key => line[key] != null))) {
          return json({ detail: 'Yangi sotuv narxini yozish uchun “Mahsulotni tahrirlash” ruxsati kerak.', code: 'permission_denied' }, 403);
        }
        body.lines.forEach(line => keys.forEach(key => delete line[key]));
      }
      const kind = body.kind || qa.docs.get(Number(path.match(/documents\/(\d+)\//)?.[1]))?.kind;
      const seen = new Map();
      for (const [index, line] of body.lines.entries()) {
        const prices = JSON.stringify(keys.map(key => (line[key] == null ? null : money(line[key]))));
        if (!keys.some(key => line[key] != null)) continue;
        const label = `${index + 1}-qator (${variantOf(line.product_variant_id)?.product_name})`;
        if (kind !== 'intake') return json({ detail: `${label}: yangi sotuv narxi faqat kirim hujjatida yoziladi.`, code: 'validation_error' }, 400);
        if (seen.has(line.product_variant_id) && seen.get(line.product_variant_id) !== prices) {
          return json({ detail: `${label}: shu tovarning boshqa qatorida yangi narx boshqacha. Narxni bitta qilib yozing.`, code: 'validation_error' }, 400);
        }
        seen.set(line.product_variant_id, prices);
      }
    }
    if (path === '/api/v1/inventory/documents/') {
      if (method === 'GET') {
        if (!page) return json({ detail: 'Ro‘yxat juda katta.', code: 'pagination_required' }, 400);
        const kind = params.get('kind'), state = params.get('status'), supplierId = Number(params.get('supplier_id') || 0);
        const terms = params.get('terms'), wanted = params.get('payment'), from = params.get('date_from'), to = params.get('date_to');
        const shopDay = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(value));
        const rows = [...qa.docs.values()]
          .filter(row => (!kind || kind === 'all' || row.kind === kind) && (!state || state === 'all' || row.status === state))
          .filter(row => (!from || shopDay(row.created_at) >= from) && (!to || shopDay(row.created_at) <= to))
          .filter(row => !supplierId || row.supplier === supplierId)
          .filter(row => !terms || (row.kind === 'intake' && row.supplier && (row.payment_terms === 'paid') === (terms === 'paid')))
          .sort((a, b) => b.id - a.id)
          .map(listRow)
          .filter(row => !wanted || (wanted === 'open' && ['unpaid', 'partial'].includes(row.payment_status))
            || (wanted === 'overdue' && row.payment_overdue) || (wanted === 'paid' && row.payment_status === 'paid'));
        return paged(rows);
      }
      const number = Math.max(0, ...[...qa.docs.values()].filter(row => row.kind === body.kind).map(row => row.number)) + 1;
      const { lines, kind, supplier_id: supplier = null, invoice_number = '', invoice_date = null, payment_due_on = null, note = '',
        payment_terms = '', payment_method = '', paid_now_amount = null, paid_now_currency = '' } = body;
      return json(detail(addDocument({ kind, number, supplier, invoice_number, invoice_date, payment_due_on, note,
        payment_terms, payment_method, paid_now_amount, paid_now_currency }, lines)), 201);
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
      for (const name of ['invoice_number', 'invoice_date', 'payment_due_on', 'note',
        'payment_terms', 'payment_method', 'paid_now_amount', 'paid_now_currency']) if (name in body) row[name] = body[name];
      if ('supplier_id' in body) row.supplier = body.supplier_id;
      return json(detail(row));
    }
    if (match[2] === 'complete/') {
      // The first line of a product with new prices sets them on the product.
      const priced = new Set();
      for (const line of row.lines) {
        if (row.kind !== 'intake' || priced.has(line.product_variant)) continue;
        const prices = PRICE_FIELDS.filter(field => line[`new_${field}`] != null);
        if (!prices.length) continue;
        priced.add(line.product_variant);
        prices.forEach(field => { variantOf(line.product_variant)[field] = line[`new_${field}`]; });
      }
      Object.assign(row, { status: 'completed', completed_by_name: 'Sessiya Sinov', completed_at: `${day}T09:45:00Z` });
      row.lines.forEach((line, index) => { line.movement = 700 + index; });
      recordDocument(row);
      // Like the server: goods paid as they are taken are paid with the document itself.
      if (row.kind === 'intake' && row.supplier) {
        row.payment_terms ||= 'credit';
        const now = row.payment_terms === 'paid' ? costTotals(row) : row.payment_terms === 'partial' ? { [row.paid_now_currency]: row.paid_now_amount } : {};
        for (const [currency, amount] of Object.entries(now)) {
          addEntry({ supplier: row.supplier, kind: 'payment', currency, amount: (-Number(amount)).toFixed(2), method: row.payment_method, document: row.id });
        }
      }
      return json(detail(row));
    }
    if (match[2] === 'cancel/') {
      Object.assign(row, { status: 'cancelled', cancelled_by_name: 'Sessiya Sinov', cancel_reason: body.reason || '' });
      return json(detail(row));
    }
    return json({ detail: 'Kutilmagan so‘rov.', code: 'unexpected' }, 400);
  };
}
