// Synthetic customer API for tests/customers.browser.mjs («Mijoz nasiyalari»: add, edit,
// archive, restore, delete for good). Installed after installAuthFixture: it answers its own
// routes and hands the rest on. Like the server it refuses archiving or deleting a customer
// who still owes or has a credit, keeps a customer with receipts as a nameless row that no
// list shows, and lets only the owner (or deputy) delete for good. No real API is called.
export function installCustomersFixture() {
  const role = sessionStorage.getItem('customersQA.role') || 'owner';
  if (role !== 'owner') {
    // "clerk" manages customers but is not the owner; "collector" only takes debt payments.
    const permissions = role === 'clerk'
      ? ['sales.manage_counterparty', 'sales.record_debt_payment', 'sales.view_sale']
      : ['sales.record_debt_payment', 'sales.view_sale'];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', first_name: 'Xodim', last_name: 'Mijozlar', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const owner = role === 'owner';
  const customers = [
    { id: 21, name: 'Aziz aka', phone_number: '+998901112233', debt_balance_uzs: '60000.00', sales: 3, payments: 1 },
    { id: 22, name: 'Bekzod', phone_number: '+998902223344', sales: 2, payments: 1 },
    { id: 23, name: 'Dilnoza opa', phone_number: '+998903334455' },
    { id: 24, name: 'Eski hamkor', phone_number: '+998904445566', is_active: false, sales: 1 },
  ].map(row => ({
    target_tenant: null, target_tenant_name: null, debt_balance_uzs: '0.00', debt_balance_usd: '0.00', debt_due_date: null,
    note: '', is_active: true, created_at: '2026-11-01T06:00:00Z', last_payment: null, debt_limit_uzs: null,
    sales: 0, payments: 0, erased: false, ...row,
  }));
  const qa = window.customersQA = { requests: [], customers, role };
  const open = row => Number(row.debt_balance_uzs) !== 0 || Number(row.debt_balance_usd) !== 0;
  const view = ({ sales, payments, erased, ...row }) => row; // eslint-disable-line no-unused-vars
  let nextId = 31;
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    if (!path.startsWith('/api/v1/sales/counterparties/')) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const fail = detail => json({ detail }, 400);
    const visible = customers.filter(row => !row.erased);
    const customer = id => customers.find(row => row.id === Number(id));
    const phoneTaken = (phone, except) => visible.find(row => row.phone_number === phone && row.id !== except);
    let match;
    if (path === '/api/v1/sales/counterparties/' && method === 'GET') {
      const search = (url.searchParams.get('search') || '').toLowerCase();
      const active = url.searchParams.get('active') || 'true';
      const balance = url.searchParams.get('balance_status') || 'all';
      const rows = visible
        .filter(row => active === 'all' || row.is_active === (active === 'true'))
        .filter(row => !search || row.name.toLowerCase().includes(search) || row.phone_number.includes(search))
        .filter(row => balance === 'all' || (balance === 'debtors' ? Number(row.debt_balance_uzs) > 0 : balance === 'settled' ? !open(row) : Number(row.debt_balance_uzs) < 0));
      const live = visible.filter(row => row.is_active);
      return json({
        count: rows.length, next: null, previous: null, results: rows.map(view),
        summary: {
          total_count: live.length, debtors_count: live.filter(row => Number(row.debt_balance_uzs) > 0).length,
          credit_count: 0, settled_count: live.filter(row => !open(row)).length,
          archived_count: visible.filter(row => !row.is_active).length,
          total_debt_uzs: live.reduce((sum, row) => sum + Math.max(Number(row.debt_balance_uzs), 0), 0).toFixed(2),
          total_debt_usd: '0.00', total_credit_uzs: '0.00', total_credit_usd: '0.00',
          business_date: '2026-12-17', debt_due_filter_version: 1, due_soon_days: 7, applied_due_status: '',
        },
      });
    }
    if (path === '/api/v1/sales/counterparties/' && method === 'POST') {
      const taken = body.phone_number && phoneTaken(body.phone_number);
      if (taken) return fail(taken.is_active ? `${body.phone_number} raqamli kontragent allaqachon mavjud.` : `${body.phone_number} raqami arxivdagi «${taken.name}» mijozga tegishli. Uni «Arxiv» bo‘limidan qaytaring.`);
      const opening = [body.opening_debt_uzs, body.opening_debt_usd].map(value => Number(value || 0));
      if (opening.some(value => !Number.isFinite(value) || value < 0)) return json({ opening_debt_uzs: ['Noto‘g‘ri summa.'] }, 400);
      const row = {
        ...customers[2], id: nextId++, name: body.name, phone_number: body.phone_number, phone_number_2: body.phone_number_2, note: body.note || '', debt_due_date: body.debt_due_date,
        debt_balance_uzs: opening[0].toFixed(2), debt_balance_usd: opening[1].toFixed(2), is_active: true,
        sales: 0, payments: opening.filter(Boolean).length, erased: false,
      };
      customers.push(row);
      return json(view(row), 201);
    }
    if ((match = path.match(/^\/api\/v1\/sales\/counterparties\/(\d+)\/$/))) {
      const row = customer(match[1]);
      if (!row) return json({ detail: 'Topilmadi.' }, 404);
      if (method === 'GET') return json(view(row));
      if (role === 'collector') return json({ detail: 'Sizda bu amal uchun ruxsat yo‘q.' }, 403);
      if (row.erased) return fail('Bu mijoz butunlay o‘chirilgan.');
      if (method === 'DELETE' || body?.is_active === false) {
        if (open(row)) return fail('Avval mijozning qarzi yoki ortiqcha to‘lovini yakunlang.');
        row.is_active = false;
        return method === 'DELETE' ? json({ detail: 'Kontragent arxivlandi.' }) : json(view(row));
      }
      if (body.phone_number !== undefined) {
        const taken = phoneTaken(body.phone_number, row.id);
        if (taken) return fail(`${body.phone_number} raqamli kontragent allaqachon mavjud.`);
        row.phone_number = body.phone_number;
        row.phone_number_2 = body.phone_number_2;
      }
      for (const key of ['name', 'note', 'debt_due_date', 'is_active']) if (body[key] !== undefined) row[key] = body[key];
      return json(view(row));
    }
    if ((match = path.match(/^\/api\/v1\/sales\/counterparties\/(\d+)\/delete\/$/))) {
      const row = customer(match[1]);
      if (!owner) return json({ detail: 'Mijozni butunlay o‘chirish faqat do‘kon egasi yoki o‘rinbosarga ruxsat etilgan.' }, 403);
      const blocker = row.erased ? 'Bu mijoz allaqachon o‘chirilgan.' : open(row) ? 'Mijozda qarz yoki ortiqcha to‘lov bor. Avval hisobni yoping, keyin o‘chiring.' : '';
      const plan = { id: row.id, name: row.name, sales_count: row.sales, payments_count: row.payments, mode: row.sales || row.payments ? 'erase' : 'remove', blocker };
      if (method === 'GET') return json(plan);
      if (blocker) return fail(blocker);
      if (plan.mode === 'remove') customers.splice(customers.indexOf(row), 1);
      else Object.assign(row, { erased: true, is_active: false, name: 'O‘chirilgan mijoz', phone_number: `ochirilgan-${row.id}`, note: '' });
      return json({ ...plan, detail: 'Mijoz butunlay o‘chirildi.' });
    }
    if (/^\/api\/v1\/sales\/counterparties\/\d+\/(sales|payments)\/$/.test(path)) {
      return json({ count: 0, next: null, previous: null, results: [], summary: {} });
    }
    return previous(input, options);
  };
}
