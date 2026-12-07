// Synthetic bundles and warehouse-document API for tests/bundles.browser.mjs (F-12). Installed
// after installAuthFixture: it answers its own routes and hands the rest on. Like the server
// (apps/catalog/services/bundle_service.py and apps/inventory/services/bundle_assembly.py) it
// refuses a bundle inside a bundle, counts how many could be made from the shortest component,
// moves the components' value into the bundle when it is assembled and splits it back when the
// bundle is taken apart, and refuses a draft written against an older recipe with 409
// "bundle_recipe_changed". Recipes, documents, stock and the role live in sessionStorage, so a
// new page keeps them. No real API is ever called.
export function installBundleFixture() {
  const role = sessionStorage.getItem('bundlesQA.role') || 'owner';
  const PERMISSIONS = {
    reader: ['catalog.view_product', 'inventory.view_stock'],
    worker: ['catalog.view_product', 'inventory.view_stock', 'inventory.adjust_stock', 'catalog.change_product'],
    nocost: ['catalog.view_product', 'inventory.view_stock', 'inventory.adjust_stock', 'catalog.change_product'],
  };
  if (role !== 'owner') {
    const permissions = PERMISSIONS[role] || PERMISSIONS.reader;
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, {
      role: 'staff', first_name: 'Omborchi', last_name: 'Sinov', tenants: [tenant], permissions,
    });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  // The owner and a worker see purchase prices; the "nocost" role is the one that must not.
  const showCost = role === 'owner' || role === 'worker';
  const stored = (key, fallback) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
  const keep = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));

  const VARIANTS = [
    { id: 61, product_name: 'Choy 100 g', name: 'Standart', sku: 'CHY-1', barcode: '00061', unit: 'dona', currency: 'UZS', price_recommended: '15000.00', price_min: '12000.00', price_partner: '11000.00' },
    { id: 62, product_name: 'Piyola', name: 'Standart', sku: 'PYL-1', barcode: '00062', unit: 'dona', currency: 'UZS', price_recommended: '8000.00', price_min: '7000.00', price_partner: '6500.00' },
    { id: 63, product_name: 'Sovg‘a to‘plami', name: 'Standart', sku: 'SVG-1', barcode: '00063', unit: 'dona', currency: 'UZS', price_recommended: '70000.00', price_min: '60000.00', price_partner: '58000.00' },
    { id: 64, product_name: 'Katta sovg‘a', name: 'Standart', sku: 'SVG-2', barcode: '00064', unit: 'dona', currency: 'UZS', price_recommended: '150000.00', price_min: '130000.00', price_partner: '125000.00' },
  ].map(row => ({ ...row, expired_batches: [] }));

  const SEED_STOCK = { 61: '100.000', 62: '100.000', 63: '0.000', 64: '0.000' };
  const COST = { 61: '2000.00', 62: '5000.00' };
  const SEED_RECIPES = [{
    id: 1, variant: 63, is_active: true, note: 'Yangi yil sovg‘asi', revision: 1,
    lines: [{ variant: 61, quantity: '2.000' }, { variant: 62, quantity: '4.000' }],
    updated_at: '2026-12-01T06:00:00Z',
  }];

  const qa = window.bundlesQA = {
    role,
    requests: [],
    get recipes() { return stored('bundlesQA.recipes', SEED_RECIPES); },
    get stock() { return stored('bundlesQA.stock', SEED_STOCK); },
    get docs() { return stored('bundlesQA.docs', []); },
    get costs() { return stored('bundlesQA.costs', COST); },
  };

  const money = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  const cents = value => Math.round(Number(value) * 100);
  const qty = value => (Math.round(Number(value) * 1000) / 1000).toFixed(3);
  const variantOf = id => VARIANTS.find(row => row.id === Number(id));
  const nameOf = id => {
    const row = variantOf(id);
    if (!row) return 'Tovar';
    return row.name && row.name !== 'Standart' ? `${row.product_name} (${row.name})` : row.product_name;
  };
  const held = id => Number(qa.stock[id] || 0);
  const costOf = id => (qa.costs[id] == null ? null : qa.costs[id]);

  const moveStock = (id, delta) => {
    const next = { ...qa.stock, [id]: qty(held(id) + delta) };
    keep('bundlesQA.stock', next);
  };
  const setCost = (id, value) => keep('bundlesQA.costs', { ...qa.costs, [id]: value == null ? null : money(value) });

  const buildable = recipe => {
    if (!recipe.lines.length) return 0;
    return Math.max(0, Math.min(...recipe.lines.map(line => Math.floor(held(line.variant) / Number(line.quantity)))));
  };
  const recipeCost = recipe => {
    let total = 0;
    for (const line of recipe.lines) {
      const cost = costOf(line.variant);
      if (cost == null) return null;
      total += Math.round((Number(line.quantity) * cents(cost)));
    }
    return money(total / 100);
  };
  const row = recipe => {
    const variant = variantOf(recipe.variant);
    const payload = {
      id: recipe.id, variant: recipe.variant, product_name: variant.product_name, variant_name: variant.name,
      name: nameOf(recipe.variant), sku: variant.sku, unit: variant.unit, currency: variant.currency,
      stock: qty(held(recipe.variant)), is_active: recipe.is_active, note: recipe.note, revision: recipe.revision,
      buildable: buildable(recipe), updated_at: recipe.updated_at, updated_by_name: 'Sessiya Sinov',
      components: recipe.lines.map(line => ({
        variant: line.variant, product_name: variantOf(line.variant).product_name, variant_name: variantOf(line.variant).name,
        name: nameOf(line.variant), sku: variantOf(line.variant).sku, unit: variantOf(line.variant).unit,
        quantity: qty(line.quantity), stock: qty(held(line.variant)),
        ...(showCost ? { cost_price: costOf(line.variant) } : {}),
      })),
    };
    if (showCost) payload.cost_price = recipeCost(recipe);
    return payload;
  };

  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const noContent = () => new Response(null, { status: 204 });

  // The server's checks on a recipe, in the same order and with the same words.
  const checkLines = (lines, bundleId) => {
    if (!lines?.length) return 'To‘plam tarkibida kamida bitta tovar bo‘lishi kerak.';
    const seen = new Set();
    for (const [index, line] of lines.entries()) {
      const id = Number(line.product_variant);
      if (seen.has(id)) return `${index + 1}-qator: bu tovar tarkibda allaqachon bor. Miqdorini birlashtiring.`;
      seen.add(id);
      if (id === Number(bundleId)) return 'To‘plam o‘z tarkibiga kira olmaydi.';
      if (!variantOf(id)) return `${index + 1}-qatordagi tovar topilmadi.`;
      if (qa.recipes.some(recipe => recipe.variant === id)) return `«${nameOf(id)}» ham to‘plam: to‘plam ichiga to‘plam qo‘shilmaydi.`;
      const quantity = Number(line.quantity);
      if (!(quantity > 0)) return `${index + 1}-qator: miqdor 0 dan katta bo‘lsin.`;
      if (variantOf(id).unit === 'dona' && Math.round(quantity * 1000) % 1000 !== 0) {
        return `${index + 1}-qator: «${nameOf(id)}» dona tovar, miqdori butun son bo‘lsin.`;
      }
    }
    return null;
  };

  const KINDS = { assemble: ['TY', 'To‘plam yig‘ish'], disassemble: ['TA', 'To‘plamni ajratish'] };

  const documentPayload = document => {
    const recipe = qa.recipes.find(item => item.variant === document.variant && item.is_active);
    const count = Number(document.quantity);
    const variant = variantOf(document.variant);
    let bundle = null;
    if (document.status === 'completed') {
      bundle = { revision: document.revision, components: document.parts.map(part => ({ ...part })), changed: false };
    } else if (!recipe) {
      bundle = { revision: document.revision, components: [], changed: false,
        error: `To‘plam (${nameOf(document.variant)}): «${nameOf(document.variant)}» to‘plam emas — avval uning tarkibini kiriting.` };
    } else {
      bundle = {
        revision: recipe.revision,
        changed: document.revision != null && document.revision !== recipe.revision,
        components: recipe.lines.map(line => ({
          variant: line.variant, name: nameOf(line.variant), unit: variantOf(line.variant).unit,
          per_bundle: qty(line.quantity), quantity: qty(Number(line.quantity) * count), stock: qty(held(line.variant)),
        })),
      };
    }
    // The component list is for everyone; the value goes in bundle_cost, behind the permission.
    const components = bundle.components.map(part => Object.fromEntries(
      Object.entries(part).filter(([key]) => key !== 'cost'),
    ));
    const payload = {
      id: document.id, kind: document.kind, kind_label: KINDS[document.kind][1], number: document.number,
      display_number: `${KINDS[document.kind][0]}-${String(document.number).padStart(5, '0')}`,
      status: document.status, status_label: { draft: 'Qoralama', completed: 'Yakunlangan', cancelled: 'Bekor qilingan' }[document.status],
      supplier: null, supplier_name: '', supplier_tax_id: '', invoice_number: '', invoice_date: null, payment_due_on: null,
      note: document.note || '', scope_category: null, scope_category_name: '', scope_supplier: null, scope_supplier_name: '',
      scope_label: '', lines_count: 1, payment_status: null, payment_overdue: false, paid_totals: null,
      created_by_name: 'Sessiya Sinov', created_at: '2026-12-07T06:00:00Z',
      completed_by_name: document.status === 'completed' ? 'Sessiya Sinov' : '',
      completed_at: document.status === 'completed' ? '2026-12-07T06:30:00Z' : null,
      cancelled_at: null, cancel_reason: '', cancelled_by_name: '', completion_pending: false, completion_error: '',
      stocktake: null, sale_totals: {}, expected_profit: null,
      bundle: { ...bundle, components },
      lines: [{
        id: document.id * 10, position: 1, product_variant: document.variant,
        product_name: variant.product_name, variant_name: variant.name, sku: variant.sku, barcode: variant.barcode,
        mxik: null, unit: variant.unit, currency: variant.currency, quantity: qty(count),
        sale_price: variant.price_recommended, current_price_recommended: variant.price_recommended,
        current_price_min: variant.price_min, current_price_partner: variant.price_partner,
        new_price_recommended: null, new_price_min: null, new_price_partner: null,
        batch: null, batch_code: '', batch_label: '', expires_on: null, reason: '', reason_label: '', note: '',
        movement: document.status === 'completed' ? 900 + document.id : null,
        stock_quantity: qty(held(document.variant)),
        ...(showCost ? { cost_price: document.unitCost ?? null, cost_total: document.unitCost == null ? null : money(Number(document.unitCost) * count) } : {}),
      }],
    };
    if (showCost) {
      payload.cost_totals = document.value == null ? {} : { UZS: document.value };
      // Like the server: only a completed document's parts carry a value, so a draft sends none.
      payload.bundle_cost = bundle.components.filter(part => 'cost' in part)
        .map(part => ({ variant: part.variant, cost: part.cost ?? null }));
    }
    return payload;
  };

  // Completing: the components leave and the bundle arrives with their value, or the other way
  // round. Nothing is created or lost, so what the shop holds is worth the same afterwards.
  const complete = document => {
    const recipe = qa.recipes.find(item => item.variant === document.variant && item.is_active);
    if (!recipe) {
      return json({ detail: `To‘plam (${nameOf(document.variant)}): «${nameOf(document.variant)}» to‘plam emas — avval uning tarkibini kiriting.` }, 400);
    }
    if (document.revision != null && document.revision !== recipe.revision) {
      // The draft keeps the revision it was written against: nothing moves until it is saved again.
      return json({
        detail: `To‘plam (${nameOf(document.variant)}): tarkib o‘zgargan. Hujjatni yangi tarkib bilan qaytadan ko‘rib chiqing.`,
        code: 'bundle_recipe_changed', revision: recipe.revision, document: documentPayload(document),
      }, 409);
    }
    const count = Number(document.quantity);
    const parts = [];
    if (document.kind === 'assemble') {
      for (const line of recipe.lines) {
        const moved = Number(line.quantity) * count;
        if (held(line.variant) < moved) {
          return json({ detail: `To‘plam (${nameOf(document.variant)}): omborda ${qty(held(line.variant))} bor, ${qty(moved)} chiqarilmoqda.` }, 400);
        }
      }
      let value = 0;
      let known = true;
      for (const line of recipe.lines) {
        const moved = Number(line.quantity) * count;
        const unit = costOf(line.variant);
        moveStock(line.variant, -moved);
        const part = unit == null ? null : money((moved * cents(unit)) / 100);
        if (part == null) known = false; else value += cents(part);
        parts.push({ variant: line.variant, name: nameOf(line.variant), unit: variantOf(line.variant).unit, quantity: qty(moved), cost: part });
      }
      moveStock(document.variant, count);
      document.unitCost = known ? money(value / 100 / count) : null;
      document.value = known ? money(value / 100) : null;
      if (known) setCost(document.variant, document.unitCost);
    } else {
      if (held(document.variant) < count) {
        return json({ detail: `To‘plam (${nameOf(document.variant)}): omborda ${qty(held(document.variant))} bor, ${qty(count)} chiqarilmoqda.` }, 400);
      }
      const unit = costOf(document.variant);
      const total = unit == null ? null : cents(unit) * count;
      moveStock(document.variant, -count);
      // Each component's share follows what it is worth on its own, to the last tiyin.
      const weights = recipe.lines.map(line => Number(line.quantity) * count * cents(costOf(line.variant) ?? 0));
      const sum = weights.reduce((a, b) => a + b, 0);
      let used = 0;
      recipe.lines.forEach((line, index) => {
        const moved = Number(line.quantity) * count;
        moveStock(line.variant, moved);
        let part = null;
        if (total != null) {
          part = index === recipe.lines.length - 1
            ? total - used
            : Math.round(sum > 0 ? (total * weights[index]) / sum : total / recipe.lines.length);
          used += part;
        }
        parts.push({ variant: line.variant, name: nameOf(line.variant), unit: variantOf(line.variant).unit,
          quantity: qty(moved), cost: part == null ? null : money(part / 100) });
      });
      document.unitCost = unit;
      document.value = total == null ? null : money(total / 100);
    }
    document.parts = parts;
    document.revision = recipe.revision;
    document.status = 'completed';
    keep('bundlesQA.docs', qa.docs.map(item => (item.id === document.id ? document : item)));
    return json(documentPayload(document));
  };

  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = (options.method || 'GET').toUpperCase();
    const mine = path.startsWith('/api/v1/catalog/bundles') || path.startsWith('/api/v1/inventory/documents')
      || path === '/api/v1/catalog/variants/' || /^\/api\/v1\/inventory\/stock\/\d+\/$/.test(path)
      || path === '/api/v1/tenants/current/';
    if (!mine) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const page = Number(url.searchParams.get('page')) || 1, size = Number(url.searchParams.get('page_size')) || 20;
    const paged = rows => json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size) });
    let match;

    if (path === '/api/v1/catalog/variants/') {
      const lookup = (url.searchParams.get('lookup') || '').toLowerCase();
      const search = (url.searchParams.get('search') || '').toLowerCase();
      const rows = VARIANTS
        .filter(item => (!lookup || item.barcode === lookup || item.sku.toLowerCase() === lookup))
        .filter(item => (!search || nameOf(item.id).toLowerCase().includes(search) || item.sku.toLowerCase().includes(search)))
        .map(item => ({ ...item, stock_quantity: qty(held(item.id)), ...(showCost ? { last_cost_price: costOf(item.id) } : {}) }));
      return paged(rows);
    }
    if ((match = path.match(/^\/api\/v1\/inventory\/stock\/(\d+)\/$/))) {
      const id = Number(match[1]);
      return json({ product_variant: id, quantity: qty(held(id)), ...(showCost ? { last_cost_price: costOf(id) } : {}) });
    }
    if (path === '/api/v1/tenants/current/') {
      return json({ id: 7, name: 'Birinchi do‘kon', usd_rate: '12800', receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' }, settings_revision: 'r1' });
    }

    if (path === '/api/v1/catalog/bundles/') {
      if (method === 'POST') {
        if (!['owner', 'worker', 'nocost'].includes(role)) return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
        const bundleId = Number(body.variant_id);
        if (qa.recipes.some(item => item.variant === bundleId)) {
          return json({ detail: `«${nameOf(bundleId)}» uchun tarkib allaqachon kiritilgan.` }, 400);
        }
        const problem = checkLines(body.lines, bundleId);
        if (problem) return json({ detail: problem }, 400);
        const recipe = {
          id: Math.max(0, ...qa.recipes.map(item => item.id)) + 1, variant: bundleId,
          is_active: body.is_active !== false, note: body.note || '', revision: 1,
          lines: body.lines.map(line => ({ variant: Number(line.product_variant), quantity: qty(line.quantity) })),
          updated_at: '2026-12-07T07:00:00Z',
        };
        keep('bundlesQA.recipes', [...qa.recipes, recipe]);
        return json(row(recipe), 201);
      }
      const search = (url.searchParams.get('search') || '').toLowerCase();
      const active = (url.searchParams.get('active') || '').toLowerCase();
      const rows = qa.recipes
        .filter(item => !search || nameOf(item.variant).toLowerCase().includes(search) || variantOf(item.variant).sku.toLowerCase().includes(search))
        .filter(item => !active || (active === 'true') === item.is_active)
        .sort((a, b) => nameOf(a.variant).localeCompare(nameOf(b.variant)))
        .map(row);
      return paged(rows);
    }
    if ((match = path.match(/^\/api\/v1\/catalog\/bundles\/(\d+)\/$/))) {
      const recipe = qa.recipes.find(item => item.id === Number(match[1]));
      if (!recipe) return json({ detail: 'Topilmadi.' }, 404);
      if (method === 'PATCH') {
        if (role === 'reader') return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
        const next = { ...recipe };
        if (body.lines) {
          const problem = checkLines(body.lines, recipe.variant);
          if (problem) return json({ detail: problem }, 400);
          const lines = body.lines.map(line => ({ variant: Number(line.product_variant), quantity: qty(line.quantity) }));
          // Only a change to what moves makes a written draft out of date.
          if (JSON.stringify(lines) !== JSON.stringify(recipe.lines)) next.revision = recipe.revision + 1;
          next.lines = lines;
        }
        if ('note' in body) next.note = body.note;
        if ('is_active' in body) next.is_active = body.is_active;
        keep('bundlesQA.recipes', qa.recipes.map(item => (item.id === next.id ? next : item)));
        return json(row(next));
      }
      if (method === 'DELETE') {
        if (role === 'reader') return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
        if (qa.docs.some(doc => doc.variant === recipe.variant && doc.status === 'completed')) {
          return json({ detail: 'Bu to‘plam hujjatlarda ishlatilgan: tarkibni o‘chirib bo‘lmaydi, to‘xtatib qo‘ying.' }, 400);
        }
        keep('bundlesQA.recipes', qa.recipes.filter(item => item.id !== recipe.id));
        return noContent();
      }
      return json(row(recipe));
    }

    if (path === '/api/v1/inventory/documents/') {
      if (method === 'POST') {
        if (!KINDS[body.kind]) return json({ detail: 'Hujjat turi noto‘g‘ri.' }, 400);
        if (!body.lines || body.lines.length !== 1) return json({ detail: 'To‘plam hujjatida bitta qator bo‘ladi: to‘plam va soni.' }, 400);
        const line = body.lines[0];
        const recipe = qa.recipes.find(item => item.variant === Number(line.product_variant_id));
        const label = `To‘plam (${nameOf(line.product_variant_id)})`;
        if (Math.round(Number(line.quantity) * 1000) % 1000 !== 0) return json({ detail: `${label}: to‘plam soni butun son bo‘lsin.` }, 400);
        if (!recipe) return json({ detail: `${label}: «${nameOf(line.product_variant_id)}» to‘plam emas — avval uning tarkibini kiriting.` }, 400);
        if (!recipe.is_active) return json({ detail: `${label}: «${nameOf(line.product_variant_id)}» to‘plami to‘xtatilgan.` }, 400);
        const document = {
          id: Math.max(0, ...qa.docs.map(item => item.id)) + 1,
          number: qa.docs.filter(item => item.kind === body.kind).length + 1,
          kind: body.kind, status: 'draft', variant: Number(line.product_variant_id), quantity: qty(line.quantity),
          note: body.note || '', revision: recipe.revision, parts: [], unitCost: null, value: null,
        };
        keep('bundlesQA.docs', [...qa.docs, document]);
        return json(documentPayload(document), 201);
      }
      const kind = url.searchParams.get('kind');
      const rows = qa.docs
        .filter(item => !kind || kind === 'all' || item.kind === kind)
        .sort((a, b) => b.id - a.id)
        .map(documentPayload);
      return paged(rows);
    }
    if ((match = path.match(/^\/api\/v1\/inventory\/documents\/(\d+)\/(complete\/|cancel\/)?$/))) {
      const document = qa.docs.find(item => item.id === Number(match[1]));
      if (!document) return json({ detail: 'Topilmadi.' }, 404);
      if (!match[2] && method === 'GET') return json(documentPayload(document));
      if (document.status !== 'draft') return json({ detail: 'Hujjat yakunlangan yoki bekor qilingan.' }, 400);
      if (!match[2] && method === 'PATCH') {
        if (body.lines?.length) {
          const line = body.lines[0];
          const recipe = qa.recipes.find(item => item.variant === Number(line.product_variant_id));
          if (!recipe) return json({ detail: `To‘plam (${nameOf(line.product_variant_id)}): «${nameOf(line.product_variant_id)}» to‘plam emas.` }, 400);
          if (Math.round(Number(line.quantity) * 1000) % 1000 !== 0) return json({ detail: 'To‘plam soni butun son bo‘lsin.' }, 400);
          document.variant = Number(line.product_variant_id);
          document.quantity = qty(line.quantity);
          // Saving the draft is how the person says they have seen the recipe as it is now.
          document.revision = recipe.revision;
        }
        if ('note' in body) document.note = body.note;
        keep('bundlesQA.docs', qa.docs.map(item => (item.id === document.id ? document : item)));
        return json(documentPayload(document));
      }
      if (match[2] === 'complete/') return complete(document);
      if (match[2] === 'cancel/') {
        document.status = 'cancelled';
        keep('bundlesQA.docs', qa.docs.map(item => (item.id === document.id ? document : item)));
        return json(documentPayload(document));
      }
    }
    return json({ detail: 'Kutilmagan so‘rov.' }, 400);
  };
}
