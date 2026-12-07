// Synthetic prices API for tests/prices.browser.mjs. The starting answers are the server's own
// for a made-up sample shop (neutral names; recorded once from the real backend on 2026-12-07 by
// a generator kept outside the repository). From there the fixture behaves like the server:
// it filters and pages the table and the history, refuses what the server refuses, saves a
// revaluation as one batch with history rows, and can play "someone else changed bread meanwhile"
// once, answering 409 with the server's message and the price now. No real API is ever called.
// sessionStorage "pricesQA.role": "keeper" may change prices but sees no purchase prices;
// "viewer" may only look at products (history only).
export function installPricesFixture() {
  const DATA = {"today":"2026-12-07","ids":{"Sut 1 l":34410,"Non":34411,"Guruch":34412,"Shakar":34413,"Tuxum":34414,"Choy 100 g":34415,"Mineral suv 1,5 l":34416,"Olma sharbati 1 l":34417,"Kofe mashinasi":34418},"categories":[{"id":14589,"name":"Oziq-ovqat","kod":"00","parent":null,"currency":"UZS","is_active":true},{"id":14590,"name":"Ichimliklar","kod":"01","parent":null,"currency":"UZS","is_active":true},{"id":14591,"name":"Texnika","kod":"02","parent":null,"currency":"USD","is_active":true}],"rows":[{"id":34415,"product":19441,"product_name":"Choy 100 g","variant_name":"Standart","sku":"000006","code":"01/20","barcode":null,"unit":"dona","currency":"UZS","category_name":"Ichimliklar","price_partner":"19000.00","price_min":"21000.00","price_recommended":"22000.00","stock_quantity":"29.000","last_changed_at":"2026-12-06T15:34:03.298711Z","last_cost":"16000.00","markup":"37.5"},{"id":34412,"product":19438,"product_name":"Guruch","variant_name":"Standart","sku":"000003","code":"00/17","barcode":null,"unit":"kg","currency":"UZS","category_name":"Oziq-ovqat","price_partner":"16000.00","price_min":"17000.00","price_recommended":"18000.00","stock_quantity":"79.000","last_changed_at":"2026-12-04T07:34:03.298711Z","last_cost":"14500.00","markup":"24.1"},{"id":34418,"product":19444,"product_name":"Kofe mashinasi","variant_name":"Standart","sku":"000009","code":"02/110","barcode":null,"unit":"dona","currency":"USD","category_name":"Texnika","price_partner":"100.00","price_min":"110.00","price_recommended":"120.00","stock_quantity":"3.000","last_changed_at":"2026-12-06T01:34:03.298711Z","last_cost":"85.00","markup":"41.2"},{"id":34416,"product":19442,"product_name":"Mineral suv 1,5 l","variant_name":"Standart","sku":"000007","code":"01/4","barcode":null,"unit":"dona","currency":"UZS","category_name":"Ichimliklar","price_partner":"4200.00","price_min":"4500.00","price_recommended":"5000.00","stock_quantity":"300.000","last_changed_at":"2026-12-05T11:34:03.298711Z","last_cost":"3500.00","markup":"42.9"},{"id":34411,"product":19437,"product_name":"Non","variant_name":"Standart","sku":"000002","code":"00/3","barcode":null,"unit":"dona","currency":"UZS","category_name":"Oziq-ovqat","price_partner":"3500.00","price_min":"3800.00","price_recommended":"4200.00","stock_quantity":"80.000","last_changed_at":"2026-12-06T22:34:03.298711Z","last_cost":"3000.00","markup":"40.0"},{"id":34417,"product":19443,"product_name":"Olma sharbati 1 l","variant_name":"Standart","sku":"000008","code":"01/15","barcode":null,"unit":"dona","currency":"UZS","category_name":"Ichimliklar","price_partner":"14000.00","price_min":"15000.00","price_recommended":"16000.00","stock_quantity":"18.000","last_changed_at":"2026-12-05T18:34:03.298711Z","last_cost":"12000.00","markup":"33.3"},{"id":34413,"product":19439,"product_name":"Shakar","variant_name":"Standart","sku":"000004","code":"00/12","barcode":null,"unit":"kg","currency":"UZS","category_name":"Oziq-ovqat","price_partner":"12000.00","price_min":"12500.00","price_recommended":"13000.00","stock_quantity":"0.000","last_changed_at":"2026-12-04T14:34:03.298711Z","last_cost":null,"markup":null},{"id":34410,"product":19436,"product_name":"Sut 1 l","variant_name":"Standart","sku":"000001","code":"00/11","barcode":null,"unit":"dona","currency":"UZS","category_name":"Oziq-ovqat","price_partner":"10500.00","price_min":"11000.00","price_recommended":"12500.00","stock_quantity":"40.000","last_changed_at":"2026-12-06T08:34:03.298711Z","last_cost":"9500.00","markup":"31.6"},{"id":34414,"product":19440,"product_name":"Tuxum","variant_name":"Standart","sku":"000005","code":"00/1","barcode":null,"unit":"dona","currency":"UZS","category_name":"Oziq-ovqat","price_partner":"1300.00","price_min":"1500.00","price_recommended":"1600.00","stock_quantity":"120.000","last_changed_at":"2026-12-07T05:34:03.298711Z","last_cost":"1150.00","markup":"39.1"}],"history":[{"id":245,"changed_at":"2026-12-07T05:34:03.298711Z","product_variant":34414,"product_name":"Tuxum","variant_name":"Standart","sku":"000005","unit":"dona","currency":"UZS","source":"revaluation","source_label":"Qayta baholash","reference":"","note":"Ta’minotchi narxi oshdi","batch":"3fcd0d68-2203-4569-840d-43a9aa3d7395","changed_by_name":"Sessiya Sinov","old_partner":"1300.00","new_partner":"1300.00","old_min":"1400.00","new_min":"1500.00","old_recommended":"1500.00","new_recommended":"1600.00","cost_price":"1150.00","markup":"39.1"},{"id":244,"changed_at":"2026-12-06T22:34:03.298711Z","product_variant":34411,"product_name":"Non","variant_name":"Standart","sku":"000002","unit":"dona","currency":"UZS","source":"revaluation","source_label":"Qayta baholash","reference":"","note":"Ta’minotchi narxi oshdi","batch":"3fcd0d68-2203-4569-840d-43a9aa3d7395","changed_by_name":"Sessiya Sinov","old_partner":"3500.00","new_partner":"3500.00","old_min":"3800.00","new_min":"3800.00","old_recommended":"4000.00","new_recommended":"4200.00","cost_price":"3000.00","markup":"40.0"},{"id":243,"changed_at":"2026-12-06T15:34:03.298711Z","product_variant":34415,"product_name":"Choy 100 g","variant_name":"Standart","sku":"000006","unit":"dona","currency":"UZS","source":"intake","source_label":"Kirim","reference":"KR-00001","note":"","batch":"3a1a5546-06b6-4a13-87c6-bb9cb22b86bb","changed_by_name":"Sessiya Sinov","old_partner":"19000.00","new_partner":"19000.00","old_min":"20000.00","new_min":"21000.00","old_recommended":"21000.00","new_recommended":"22000.00","cost_price":"16000.00","markup":"37.5"},{"id":242,"changed_at":"2026-12-06T08:34:03.298711Z","product_variant":34410,"product_name":"Sut 1 l","variant_name":"Standart","sku":"000001","unit":"dona","currency":"UZS","source":"edit","source_label":"Tahrir","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":"10500.00","new_partner":"10500.00","old_min":"11000.00","new_min":"11000.00","old_recommended":"12000.00","new_recommended":"12500.00","cost_price":"9500.00","markup":"31.6"},{"id":241,"changed_at":"2026-12-06T01:34:03.298711Z","product_variant":34418,"product_name":"Kofe mashinasi","variant_name":"Standart","sku":"000009","unit":"dona","currency":"USD","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"100.00","old_min":null,"new_min":"110.00","old_recommended":null,"new_recommended":"120.00","cost_price":null,"markup":null},{"id":240,"changed_at":"2026-12-05T18:34:03.298711Z","product_variant":34417,"product_name":"Olma sharbati 1 l","variant_name":"Standart","sku":"000008","unit":"dona","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"14000.00","old_min":null,"new_min":"15000.00","old_recommended":null,"new_recommended":"16000.00","cost_price":null,"markup":null},{"id":239,"changed_at":"2026-12-05T11:34:03.298711Z","product_variant":34416,"product_name":"Mineral suv 1,5 l","variant_name":"Standart","sku":"000007","unit":"dona","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"4200.00","old_min":null,"new_min":"4500.00","old_recommended":null,"new_recommended":"5000.00","cost_price":null,"markup":null},{"id":238,"changed_at":"2026-12-05T04:34:03.298711Z","product_variant":34415,"product_name":"Choy 100 g","variant_name":"Standart","sku":"000006","unit":"dona","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"19000.00","old_min":null,"new_min":"20000.00","old_recommended":null,"new_recommended":"21000.00","cost_price":null,"markup":null},{"id":237,"changed_at":"2026-12-04T21:34:03.298711Z","product_variant":34414,"product_name":"Tuxum","variant_name":"Standart","sku":"000005","unit":"dona","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"1300.00","old_min":null,"new_min":"1400.00","old_recommended":null,"new_recommended":"1500.00","cost_price":null,"markup":null},{"id":236,"changed_at":"2026-12-04T14:34:03.298711Z","product_variant":34413,"product_name":"Shakar","variant_name":"Standart","sku":"000004","unit":"kg","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"12000.00","old_min":null,"new_min":"12500.00","old_recommended":null,"new_recommended":"13000.00","cost_price":null,"markup":null},{"id":235,"changed_at":"2026-12-04T07:34:03.298711Z","product_variant":34412,"product_name":"Guruch","variant_name":"Standart","sku":"000003","unit":"kg","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"16000.00","old_min":null,"new_min":"17000.00","old_recommended":null,"new_recommended":"18000.00","cost_price":null,"markup":null},{"id":234,"changed_at":"2026-12-04T00:34:03.298711Z","product_variant":34411,"product_name":"Non","variant_name":"Standart","sku":"000002","unit":"dona","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"3500.00","old_min":null,"new_min":"3800.00","old_recommended":null,"new_recommended":"4000.00","cost_price":null,"markup":null},{"id":233,"changed_at":"2026-12-03T17:34:03.298711Z","product_variant":34410,"product_name":"Sut 1 l","variant_name":"Standart","sku":"000001","unit":"dona","currency":"UZS","source":"create","source_label":"Yangi tovar","reference":"","note":"","batch":null,"changed_by_name":"Sessiya Sinov","old_partner":null,"new_partner":"10500.00","old_min":null,"new_min":"11000.00","old_recommended":null,"new_recommended":"12000.00","cost_price":null,"markup":null}],"conflict":{"detail":"Jadval ochilgandan keyin ba’zi narxlar boshqa joyda o‘zgargan: 2-qator (Non — Standart): tavsiya narxi 4 200 edi, hozir 4 300. Jadvalni yangilang va qayta kiriting.","conflicts":[34411],"current":{"34411":{"price_partner":"3500.00","price_min":"3800.00","price_recommended":"4300.00"}},"code":"conflict"}};
  const role = sessionStorage.getItem('pricesQA.role') || 'owner';
  if (role !== 'owner') {
    const permissions = role === 'keeper' ? ['catalog.view_product', 'catalog.change_product'] : ['catalog.view_product'];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const showCost = role === 'owner';
  const canChange = role !== 'viewer';
  const copy = value => JSON.parse(JSON.stringify(value));
  const qa = window.pricesQA = {
    requests: [], downloads: [], data: DATA, role,
    rows: copy(DATA.rows), history: copy(DATA.history), conflictOnce: false, nextHistory: 1000,
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickLink() {
    if (this.href.startsWith('blob:') && this.download) { qa.downloads.push(this.download); return undefined; }
    return click.call(this);
  };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const cents = value => Math.round(Number(value) * 100);
  const money = value => (cents(value) / 100).toFixed(2);
  const grouped = digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  // The server's money_text(): "12 500", "1 234 567,50".
  const moneyText = value => {
    const amount = cents(value);
    const whole = grouped(String(Math.trunc(amount / 100)));
    return amount % 100 ? `${whole},${String(amount % 100).padStart(2, '0')}` : whole;
  };
  const markup = (price, cost) => {
    if (price == null || cost == null || !(cents(cost) > 0)) return null;
    const tenths = ((cents(price) - cents(cost)) * 1000) / cents(cost);
    return ((Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10).toFixed(1);
  };
  const LABELS = { price_partner: 'hamkor narxi', price_min: 'minimal narx', price_recommended: 'tavsiya narxi' };
  const FIELDS = ['price_partner', 'price_min', 'price_recommended'];
  const categoryIds = id => {
    const wanted = Number(id);
    return new Set(DATA.categories.filter(row => row.id === wanted || row.parent === wanted).map(row => row.name));
  };
  const matches = (row, search) => !search || [row.product_name, row.variant_name, row.sku, row.code, row.barcode]
    .some(value => String(value || '').toLowerCase().includes(search));
  const page = (rows, params) => {
    const size = Math.min(Number(params.page_size || 20), 100);
    const number = Number(params.page || 1);
    const start = (number - 1) * size;
    if (number > 1 && start >= rows.length) return null;
    return { count: rows.length, next: null, previous: null, results: rows.slice(start, start + size) };
  };
  const tableRow = row => {
    const out = copy(row);
    if (!showCost) { delete out.last_cost; delete out.markup; } else out.markup = markup(out.price_recommended, out.last_cost);
    return out;
  };
  const historyRow = row => {
    const out = copy(row);
    if (!showCost) { delete out.cost_price; delete out.markup; }
    return out;
  };
  // The shop day of a moment: Tashkent is UTC+5 all year.
  const shopDay = value => new Date(new Date(value).getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  const name = row => `${row.product_name} — ${row.variant_name}`;
  const now = () => new Date().toISOString();
  const addHistory = (row, before, fields) => {
    qa.history.unshift({
      id: qa.nextHistory++, changed_at: now(), product_variant: row.id, product_name: row.product_name, variant_name: row.variant_name,
      sku: row.sku, unit: row.unit, currency: row.currency, reference: '', note: '', batch: null,
      changed_by_name: role === 'owner' ? 'Sessiya Sinov' : 'Ombor Xodimi',
      old_partner: before.price_partner, new_partner: row.price_partner, old_min: before.price_min, new_min: row.price_min,
      old_recommended: before.price_recommended, new_recommended: row.price_recommended,
      cost_price: row.last_cost ?? null, markup: markup(row.price_recommended, row.last_cost ?? null), ...fields,
    });
  };

  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const ours = path.startsWith('/api/v1/catalog/prices/') || path === '/api/v1/catalog/categories/';
    if (!ours) return previous(input, options);
    const method = (options.method || 'GET').toUpperCase();
    const params = Object.fromEntries(url.searchParams);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    await new Promise(resolve => setTimeout(resolve, 20));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push({ path, method, params, body });

    if (path === '/api/v1/catalog/categories/') return json(DATA.categories);

    if (path === '/api/v1/catalog/prices/' && method === 'GET') {
      if (!canChange) return json({ detail: 'Sizda bu amalni bajarish uchun ruxsat yo‘q.' }, 403);
      if (params.currency && !['UZS', 'USD'].includes(params.currency)) return json({ currency: 'UZS yoki USD.' }, 400);
      const search = (params.search || '').trim().toLowerCase();
      const names = params.category ? categoryIds(params.category) : null;
      const rows = qa.rows.filter(row => (!params.currency || row.currency === params.currency)
        && (!names || names.has(row.category_name)) && matches(row, search)
        && (params.in_stock !== 'true' || Number(row.stock_quantity) > 0));
      const answer = page(rows.map(tableRow), params);
      return answer ? json(answer) : json({ detail: 'Sahifa topilmadi.' }, 404);
    }

    if (path === '/api/v1/catalog/prices/revalue/' && method === 'POST') {
      if (!canChange) return json({ detail: 'Sizda bu amalni bajarish uchun ruxsat yo‘q.' }, 403);
      const lines = body?.lines || [];
      if (!lines.length) return json({ lines: ['This list may not be empty.'] }, 400);
      if (lines.length > 500) return json({ lines: ['Ensure this field has no more than 500 elements.'] }, 400);
      const ids = lines.map(line => line.variant_id);
      if (new Set(ids).size !== ids.length) return json({ detail: 'Bitta tovar ro‘yxatda ikki marta kelgan.' }, 400);
      const rows = ids.map(id => qa.rows.find(row => row.id === id));
      if (rows.some(row => !row)) return json({ detail: 'Ba’zi tovarlar topilmadi yoki boshqa do‘konga tegishli.' }, 400);
      // "Someone else" sets bread to 4 300 right before this save.
      if (qa.conflictOnce) {
        qa.conflictOnce = false;
        const bread = qa.rows.find(row => row.id === DATA.ids.Non);
        const before = Object.fromEntries(FIELDS.map(field => [field, bread[field]]));
        bread.price_recommended = '4300.00';
        bread.last_changed_at = now();
        addHistory(bread, before, { source: 'edit', source_label: 'Tahrir', changed_by_name: 'Kassir Ikki' });
      }
      const problems = [];
      const conflicts = [];
      lines.forEach((line, index) => {
        const row = rows[index];
        const label = `${index + 1}-qator (${name(row)})`;
        const fields = FIELDS.filter(field => line[field] !== undefined && line[field] !== null);
        if (!fields.length) problems.push(`${label}: yangi narx kiritilmagan.`);
        const changed = fields.filter(field => line.seen?.[field] != null && cents(line.seen[field]) !== cents(row[field]));
        if (changed.length) conflicts.push([row.id, `${label}: ${LABELS[changed[0]]} ${moneyText(line.seen[changed[0]])} edi, hozir ${moneyText(row[changed[0]])}`]);
      });
      if (problems.length) return json({ detail: problems.slice(0, 5).join(' ') }, 400);
      if (conflicts.length) {
        const more = conflicts.length > 3 ? `; yana ${conflicts.length - 3} ta tovar` : '';
        return json({
          detail: `Jadval ochilgandan keyin ba’zi narxlar boshqa joyda o‘zgargan: ${conflicts.slice(0, 3).map(item => item[1]).join('; ')}${more}. Jadvalni yangilang va qayta kiriting.`,
          conflicts: conflicts.map(item => item[0]),
          current: Object.fromEntries(conflicts.map(([id]) => {
            const row = qa.rows.find(item => item.id === id);
            return [String(id), Object.fromEntries(FIELDS.map(field => [field, row[field]]))];
          })),
        }, 409);
      }
      const batch = crypto.randomUUID();
      const changedIds = [];
      lines.forEach((line, index) => {
        const row = rows[index];
        const before = Object.fromEntries(FIELDS.map(field => [field, row[field]]));
        FIELDS.forEach(field => { if (line[field] != null) row[field] = money(line[field]); });
        if (FIELDS.every(field => cents(before[field]) === cents(row[field]))) return;
        row.last_changed_at = now();
        changedIds.push(row.id);
        addHistory(row, before, { source: 'revaluation', source_label: 'Qayta baholash', batch, note: (body.note || '').trim() });
      });
      return json({ batch: changedIds.length ? batch : null, changed: changedIds.length, unchanged: lines.length - changedIds.length, changed_ids: changedIds });
    }

    const history = path.match(/^\/api\/v1\/catalog\/prices\/history\/(export\/)?$/);
    if (history && method === 'GET') {
      const exported = Boolean(history[1]);
      if (exported && role !== 'owner') return json({ detail: 'Faqat do‘kon egasi uchun.' }, 403);
      const sources = ['create', 'edit', 'revaluation', 'intake', 'import'];
      if (params.source && !sources.includes(params.source)) return json({ source: 'Noma’lum manba.' }, 400);
      const search = (params.search || '').trim().toLowerCase();
      const names = params.category ? categoryIds(params.category) : null;
      const categoryOf = id => qa.rows.find(row => row.id === id)?.category_name;
      const rows = qa.history.filter(row => (!params.variant || row.product_variant === Number(params.variant))
        && (!names || names.has(categoryOf(row.product_variant)))
        && (!search || matches(row, search) || String(row.reference).toLowerCase().includes(search))
        && (!params.source || row.source === params.source)
        && (!params.batch || row.batch === params.batch)
        && (!params.date_from || shopDay(row.changed_at) >= params.date_from)
        && (!params.date_to || shopDay(row.changed_at) <= params.date_to));
      if (exported) return new Response(new Blob(['PK synthetic xlsx']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
      const answer = page(rows.map(historyRow), params);
      return answer ? json(answer) : json({ detail: 'Sahifa topilmadi.' }, 404);
    }
    return json({ detail: 'Synthetic route not found.' }, 404);
  };
}
