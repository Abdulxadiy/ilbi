// Synthetic debt payments journal for tests/debtJournal.browser.mjs. Installed after installAuthFixture:
// it answers /api/v1/sales/debt-payments/ (filtered like the server: days, search, payment kind,
// currency, payments or corrections, with totals of the whole filter), its Excel export, and the card
// and payments of one customer; the rest goes on. Made-up rows on today, 2, 5, 12 and 45 days ago.
export function installDebtJournalFixture() {
  const qa = window.journalQA = { requests: [], downloads: [] };
  // A download is a click on a blob link: keep its name instead of saving a file.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickLink() {
    if (this.href.startsWith('blob:') && this.download) { qa.downloads.push(this.download); return undefined; }
    return click.call(this);
  };
  const shopDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(date);
  const daysAgo = days => new Date(Date.now() - days * 86400000);
  const customers = {
    811: { id: 811, name: 'Dilnoza Karimova', phone_number: '+998901112233', debt_balance_uzs: '120000.00', debt_balance_usd: '0.00',
      debt_due_date: null, note: '', is_active: true, last_payment: null, target_tenant: null },
    812: { id: 812, name: 'Bekzod Aliyev', phone_number: '+998935554433', debt_balance_uzs: '45000.00', debt_balance_usd: '0.00',
      debt_due_date: null, note: '', is_active: true, last_payment: null, target_tenant: null },
  };
  const made = [
    { id: 901, counterparty: 811, days: 0, amount: '150000.00', currency: 'UZS', payment_type: 'cash', note: 'Oy boshidagi qarz' },
    { id: 902, counterparty: 812, days: 2, amount: '80000.00', currency: 'UZS', payment_type: 'card' },
    { id: 903, counterparty: 811, days: 5, amount: '20.00', currency: 'USD', payment_type: 'cash', exchange_rate: '12650.000000', converted_amount_uzs: '63250.00' },
    { id: 904, counterparty: 812, days: 12, amount: '-5000.00', currency: 'UZS', payment_type: 'none', is_correction: true, note: 'Xato kiritilgan' },
    { id: 905, counterparty: 811, days: 45, amount: '30000.00', currency: 'UZS', payment_type: 'cash' },
  ];
  const rows = made.map(({ days, ...row }) => ({
    is_correction: false, note: '', exchange_rate: null, exchange_rate_source: '', exchange_rate_date: null, converted_amount_uzs: null,
    ...row,
    paid_at: daysAgo(days).toISOString(), day: shopDay(daysAgo(days)),
    recorded_by: 41, recorded_by_name: 'Jasur Rahimov', branch: 7, branch_id: 7, branch_name: 'Markaziy do‘kon',
    counterparty_name: customers[row.counterparty].name, counterparty_phone: customers[row.counterparty].phone_number,
  }));
  const cents = value => Math.round(Number(value) * 100);
  const money = value => (value / 100).toFixed(2);
  const summary = found => {
    const totals = ['UZS', 'USD'].map(currency => {
      const own = found.filter(row => row.currency === currency);
      if (!own.length) return null;
      const sum = list => list.reduce((total, row) => total + cents(row.amount), 0);
      const paid = own.filter(row => !row.is_correction);
      const corrections = own.filter(row => row.is_correction);
      return {
        currency, count: own.length, corrections_count: corrections.length, paid: money(sum(paid)),
        cash: money(sum(paid.filter(row => row.payment_type === 'cash'))), card: money(sum(paid.filter(row => row.payment_type === 'card'))),
        corrections: money(sum(corrections)), net: money(sum(own)),
      };
    }).filter(Boolean);
    return { count: found.length, totals };
  };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    const customer = path.match(/^\/api\/v1\/sales\/counterparties\/(\d+)\/(payments\/)?$/);
    if (!path.startsWith('/api/v1/sales/debt-payments/') && !customer) return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    await new Promise(resolve => setTimeout(resolve, 15));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push({ path, params });
    if (customer && !customer[2]) return json(customers[customer[1]] || { detail: 'Topilmadi' }, customers[customer[1]] ? 200 : 404);
    if (customer) {
      const own = rows.filter(row => String(row.counterparty) === customer[1]);
      return json({ count: own.length, next: null, previous: null, results: own });
    }
    if (path.endsWith('/export/')) {
      return new Response(new Blob(['PK synthetic xlsx']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    if (params.date_from && params.date_to && params.date_from > params.date_to) return json({ date_to: ['Sana oralig‘i noto‘g‘ri.'] }, 400);
    const words = (params.search || '').toLocaleLowerCase();
    const found = rows.filter(row => (!params.date_from || row.day >= params.date_from) && (!params.date_to || row.day <= params.date_to)
      && (!words || [row.counterparty_name, row.counterparty_phone, row.note].join(' ').toLocaleLowerCase().includes(words))
      && (!params.payment_type || row.payment_type === params.payment_type)
      && (!params.currency || row.currency === params.currency)
      && (!params.kind || (params.kind === 'corrections') === row.is_correction));
    found.sort((a, b) => b.paid_at.localeCompare(a.paid_at));
    const page = Number(params.page || 1), size = Number(params.page_size || 20);
    return json({ count: found.length, next: null, previous: null, results: found.slice((page - 1) * size, page * size), summary: summary(found) });
  };
}
