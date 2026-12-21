// Synthetic API for tests/receiving.browser.mjs («Tovar qabul qilish»). Installed after
// installDocumentsFixture: it answers the receiving sheet's own routes (Excel template, file
// import, categories, a new product, a free barcode, the product card) and hands the rest on.
// `sessionStorage['receivingQA.staff'] = '1'` is a storekeeper who sees purchase prices and may
// change prices but has no right to Ulgurji 2: like the server, every price_min they get is
// "0.00" and the import's answer leaves it out. No real API is ever called.
export function installReceivingFixture() {
  const staff = sessionStorage.getItem('receivingQA.staff') === '1';
  const docs = window.documentsQA;
  if (staff) {
    const permissions = [
      'inventory.add_stock_intake', 'inventory.view_stock', 'inventory.view_supplier', 'inventory.pay_supplier',
      'catalog.view_cost_price', 'catalog.change_product', 'catalog.add_product', 'catalog.view_product',
    ];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
    docs.variants.forEach(variant => { variant.price_min = '0.00'; });
  }
  const categories = [
    { id: 1, name: 'Oziq-ovqat', parent: null, currency: 'UZS' },
    { id: 2, name: 'Boshqalar', parent: null, currency: 'UZS' },
  ];
  const qa = window.receivingQA = { requests: [], staff, created: [], cards: {}, nextBarcode: 2000000000017 };
  let nextId = 60;
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const ours = ['/api/v1/inventory/documents/intake-template/', '/api/v1/inventory/documents/intake-import/',
      '/api/v1/catalog/categories/', '/api/v1/catalog/products/', '/api/v1/catalog/barcodes/new/'].includes(path)
      || /^\/api\/v1\/catalog\/(cards|products)\/\d+\/$/.test(path)
      || (path === '/api/v1/catalog/variants/' && url.searchParams.has('ids'));
    if (!ours) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, body });

    if (path.endsWith('/intake-template/')) {
      return new Response(new Blob(['shablon']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    if (path.endsWith('/intake-import/')) {
      // The file is a small CSV: Shtrix-kod;Soni;Asl narx;Ulgurji 2;Sotuv narxi.
      const text = await options.body.get('file').text();
      const rows = text.trim().split(/\r?\n/).map(line => line.split(';'));
      const problems = [];
      const lines = [];
      rows.slice(1).forEach((cells, index) => {
        const variant = docs.variants.find(item => item.barcode === cells[0]);
        if (!variant) { problems.push({ row: index + 2, message: `shtrix-kod ${cells[0]} bo‘yicha tovar topilmadi. Avval tovarni yarating.` }); return; }
        const shown = { ...variant };
        if (staff) delete shown.price_min;
        const line = { row: index + 2, variant: shown, quantity: cells[1] };
        if (cells[2]) line.cost_price = cells[2];
        if (cells[3] && !staff) line.price_min = cells[3];
        if (cells[4]) line.price_recommended = cells[4];
        lines.push(line);
      });
      if (problems.length) return json({ detail: `Faylda ${problems.length} ta xato bor. Hech narsa qo‘shilmadi.`, rows: problems }, 400);
      return json({ lines });
    }
    if (path === '/api/v1/catalog/categories/') return json(categories);
    if (path === '/api/v1/catalog/barcodes/new/') return json({ barcode: String(qa.nextBarcode++) });
    if (path === '/api/v1/catalog/products/' && method === 'POST') {
      if (docs.variants.some(variant => variant.barcode === body.barcode)) {
        return json({ barcode: ['Bu shtrix-kod boshqa tovarda bor.'], detail: 'Tekshiring.', code: 'validation_error' }, 400);
      }
      const id = nextId++;
      const variant = {
        id, product: id, product_name: body.name, name: 'Standart', sku: String(id).padStart(6, '0'), barcode: body.barcode || null,
        unit: body.unit, currency: 'UZS', stock_quantity: '0.000', price_recommended: '0.00', price_min: '0.00', price_partner: '0.00',
        mxik: body.mxik || null, category_id: body.category_id, expired_batches: [], card: null,
      };
      docs.variants.push(variant);
      qa.created.push(body);
      return json({ id, name: body.name, category: body.category_id, variants: [variant] }, 201);
    }
    if (path === '/api/v1/catalog/variants/') {
      // One row's ✎: the variant with its card, as the list endpoint gives it for ?ids=.
      const ids = url.searchParams.get('ids').split(',').map(Number);
      const rows = docs.variants.filter(variant => ids.includes(variant.id)).map(variant => ({
        category_id: 1, mxik: null, ...variant, card: qa.cards[variant.id] || { article: '', extra_barcodes: [] },
      }));
      return json({ count: rows.length, next: null, previous: null, results: rows });
    }
    const product = path.match(/^\/api\/v1\/catalog\/products\/(\d+)\/$/);
    if (product && method === 'PATCH') {
      const variant = docs.variants.find(item => item.id === body.variant_id && item.product === Number(product[1]));
      if (!variant) return json({ detail: 'Topilmadi.' }, 404);
      if ('name' in body) variant.product_name = body.name;
      if ('barcode' in body) variant.barcode = body.barcode;
      if ('category_id' in body) variant.category_id = body.category_id;
      if ('mxik' in body) variant.mxik = body.mxik;
      return json({ id: variant.product, name: variant.product_name, category: variant.category_id, variants: [variant] });
    }
    const card = path.match(/^\/api\/v1\/catalog\/cards\/(\d+)\/$/);
    if (card) {
      const id = Number(card[1]);
      const current = qa.cards[id] || { article: '', season: '', is_marked: false, is_weighted: false, plu: null, pack_name: '', pack_size: null, price_transfer: null, extra_barcodes: [] };
      if (method === 'PATCH') qa.cards[id] = { ...current, ...body };
      return json(qa.cards[id] || current);
    }
    return json({ detail: 'Kutilmagan so‘rov.' }, 400);
  };
}
