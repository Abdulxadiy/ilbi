// Synthetic day-by-day report API for tests/dailySummary.browser.mjs (F-27). Installed after
// installAuthFixture: it answers its own routes and hands the rest on. Like the server, it
// checks the period (YYYY-MM-DD, start not after end, at most 366 days) and the currency, and
// gives one row per day with totals. Every figure is made up from the day's number; no real
// API is ever called. sessionStorage chooses the role and can fail the next request with 503.
export function installDailySummaryFixture() {
  const role = sessionStorage.getItem('dailySummaryQA.role') || 'owner';
  if (role !== 'owner') {
    // "manager" sees the dashboard but not costs; "accountant" sees both.
    const permissions = role === 'accountant'
      ? ['analytics.view_dashboard', 'catalog.view_cost_price', 'sales.view_sale']
      : ['analytics.view_dashboard', 'sales.view_sale'];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', first_name: 'Hisob', last_name: 'Xodim', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const qa = window.dailySummaryQA = { requests: [], downloads: [], role };
  // A download is a click on a blob link: keep its name instead of saving a file.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickLink() {
    if (this.href.startsWith('blob:') && this.download) { qa.downloads.push(this.download); return undefined; }
    return click.call(this);
  };
  const KEYS = ['intake', 'supplier_returns', 'supplier_paid', 'receipts', 'sales', 'returned', 'cash', 'card', 'debt',
    'debt_collected', 'discount', 'promotion', 'gross_profit', 'expenses', 'salaries', 'write_offs', 'net_profit'];
  const money = value => (Math.round(value * 100) / 100).toFixed(2);
  const utc = key => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
  const row = (key, currency) => {
    const day = Number(key.slice(8, 10));
    const scale = currency === 'USD' ? 1 / 12800 : 1;
    const figures = { receipts: 0, intake: 0, supplier_returns: 0, supplier_paid: 0, sales: 0, returned: 0, cash: 0, card: 0, debt: 0, debt_collected: 0, discount: 0, promotion: 0, gross_profit: 0, expenses: 0, salaries: 0, write_offs: 0 };
    if (day % 4 !== 0) {
      const sales = (1200000 + day * 85000) * scale;
      Object.assign(figures, {
        receipts: currency === 'USD' ? Math.ceil(day / 10) : 20 + day,
        sales,
        returned: day % 5 === 0 ? 45000 * scale : 0,
        cash: sales * 0.55,
        card: sales * 0.3,
        debt: sales * 0.15,
        debt_collected: day % 2 ? 150000 * scale : 0,
        discount: day % 3 === 0 ? 25000 * scale : 0,
        promotion: day % 5 === 1 ? 40000 * scale : 0,
        gross_profit: sales * 0.22,
        expenses: (day % 7 === 1 ? 350000 : 60000) * scale,
        write_offs: day % 6 === 2 ? 38000 * scale : 0,
      });
    }
    if (day % 3 === 1) figures.intake = 2400000 * scale;
    if (day % 10 === 3) figures.supplier_returns = 120000 * scale;
    if (day % 3 === 2) figures.supplier_paid = 1800000 * scale;
    const out = { date: key };
    for (const name of KEYS) if (name !== 'net_profit') out[name] = name === 'receipts' ? figures[name] : money(figures[name]);
    out.net_profit = money(Number(out.gross_profit) - Number(out.expenses) - Number(out.salaries) - Number(out.write_offs));
    return out;
  };
  const notes = [
    { label: 'Savdo', text: 'Kun ichidagi cheklar summasi, keyin qaytarilgan tovarlarsiz. Bosh sahifadagi savdo bilan bir xil hisoblanadi.' },
    { label: 'Qaytarildi', text: 'Shu kuni sotilib, keyin qaytarilgan (bekor qilingan) tovarlar summasi.' },
    { label: 'Xarajat', text: 'Kassa chiqimlari. Ta’minotchiga to‘lovlar bu yerga kirmaydi: ular alohida ustunda.' },
    { label: 'Sof foyda', text: 'Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi.' },
  ];
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    if (path !== '/api/v1/analytics/daily-summary/' && path !== '/api/v1/analytics/daily-summary/export/') return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    // Like a real network: a request the page cancels meanwhile (React runs effects twice in
    // development) ends with AbortError and is not answered, so it uses up no failure.
    await new Promise(resolve => setTimeout(resolve, 20));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push({ method, path, params });
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const failures = Number(sessionStorage.getItem('dailySummaryQA.fail') || 0);
    if (failures > 0) {
      sessionStorage.setItem('dailySummaryQA.fail', String(failures - 1));
      return json({ detail: 'Server vaqtincha javob bermadi (sinov).' }, 503);
    }
    const permissions = window.authQA.user.tenants?.[0]?.permissions || [];
    if (role !== 'owner' && !permissions.includes('catalog.view_cost_price')) {
      return json({ detail: 'Bu hisobotda tannarx va foyda bor: tannarxni ko‘rish ruxsati kerak.' }, 403);
    }
    const pattern = /^\d{4}-\d{2}-\d{2}$/;
    const { date_from: from, date_to: to } = params;
    const currency = (params.currency || 'UZS').toUpperCase();
    if (!pattern.test(from || '') || !pattern.test(to || '')) return json({ detail: 'Sana YYYY-MM-DD shaklida bo‘lishi kerak.' }, 400);
    if (from > to) return json({ detail: 'Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.' }, 400);
    if ((utc(to) - utc(from)) / 86400000 + 1 > 366) return json({ detail: 'Hisobot oralig‘i ko‘pi bilan 366 kun bo‘lishi mumkin.' }, 400);
    if (!['UZS', 'USD'].includes(currency)) return json({ detail: 'Valyuta UZS yoki USD bo‘lishi kerak.' }, 400);
    if (path.endsWith('/export/')) {
      return new Response(new Blob(['PK synthetic xlsx']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    const days = [];
    for (let at = utc(from); at <= utc(to); at += 86400000) days.push(row(new Date(at).toISOString().slice(0, 10), currency));
    const totals = Object.fromEntries(KEYS.map(name => [name, name === 'receipts'
      ? days.reduce((sum, day) => sum + day.receipts, 0)
      : money(days.reduce((sum, day) => sum + Number(day[name]), 0))]));
    return json({
      currency, date_from: from, date_to: to, days, totals,
      columns: [{ key: 'date', label: 'Sana' }, ...KEYS.map(key => ({ key, label: key }))],
      notes,
    });
  };
}
