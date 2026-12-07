// Synthetic cash desk for tests/cashFilters.browser.mjs. Installed after installAuthFixture: it
// answers the Z-report, expense and income lists of /api/v1/cashbox/ (filtered by their `date`, like
// the server), their Excel exports and the current shift, and hands the rest on. Made-up rows on
// today, 2, 6, 20 and 70 days ago.
export function installCashListFixture() {
  const qa = window.cashQA = { requests: [], downloads: [] };
  // A download is a click on a blob link: keep its name instead of saving a file.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickLink() {
    if (this.href.startsWith('blob:') && this.download) { qa.downloads.push(this.download); return undefined; }
    return click.call(this);
  };
  const shopDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(date);
  const daysAgo = days => new Date(Date.now() - days * 86400000);
  const ages = [0, 2, 6, 20, 70];
  const reports = ages.map((days, index) => ({
    id: 301 + index, date: shopDay(daysAgo(days)), closed_at: daysAgo(days).toISOString(), closed_by_name: 'Jasur Rahimov',
    expected_cash_uzs: `${(index + 1) * 100000}.00`, actual_cash_uzs: `${(index + 1) * 100000 - (index === 1 ? 5000 : 0)}.00`,
    expected_cash_usd: '0.00', actual_cash_usd: '0.00', discrepancy_uzs: index === 1 ? '-5000.00' : '0.00', discrepancy_usd: '0.00',
  }));
  const entry = (kind, days, index) => ({
    id: 501 + index, amount: `${(index + 1) * 15000}.00`, currency: 'UZS', note: '', recorded_by_name: 'Dilnoza Karimova',
    date: shopDay(daysAgo(days)), created_at: daysAgo(days).toISOString(),
    [kind === 'expenses' ? 'category' : 'source']: `${kind === 'expenses' ? 'Chiqim' : 'Kirim'} ${501 + index}`,
  });
  const rows = {
    reports,
    expenses: ages.map((days, index) => entry('expenses', days, index)),
    income: ages.map((days, index) => entry('income', days, index)),
  };
  const zero = '0.00';
  const shift = {
    is_open: true, status: 'OPEN', shift_id: 9, shift_start: daysAgo(0).toISOString(), opening_cash_uzs: zero, opening_cash_usd: zero,
    expected_cash_uzs: '150000.00', expected_cash_usd: zero, total_sale_cash_uzs: '150000.00', total_sale_cash_usd: zero,
    total_sale_card_uzs: zero, total_sale_card_usd: zero, total_sale_debt_uzs: zero, total_sale_debt_usd: zero,
    total_extra_income_uzs: zero, total_extra_income_usd: zero, total_expenses_uzs: zero, total_expenses_usd: zero,
    collected_debt_cash_uzs: zero, collected_debt_cash_usd: zero, refund_cash_uzs: zero, refund_cash_usd: zero,
    discount_uzs: zero, discount_usd: zero, incomes: [], expenses: [],
  };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    if (!path.startsWith('/api/v1/cashbox/')) return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    await new Promise(resolve => setTimeout(resolve, 15));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push({ path, params });
    if (path === '/api/v1/cashbox/shift/current/') return json(shift);
    if (path.endsWith('/export/')) {
      return new Response(new Blob(['PK synthetic xlsx']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    const list = rows[path.split('/')[4]];
    if (list) {
      if (params.date_from && params.date_to && params.date_from > params.date_to) return json({ detail: 'Sana oralig‘i noto‘g‘ri.' }, 400);
      const found = list.filter(row => (!params.date_from || row.date >= params.date_from) && (!params.date_to || row.date <= params.date_to));
      return json({ count: found.length, next: null, previous: null, results: found });
    }
    return json({ count: 0, next: null, previous: null, results: [] });
  };
}
