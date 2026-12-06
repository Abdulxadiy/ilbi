// Synthetic stock movements for tests/movementFilters.browser.mjs. Installed after
// installAuthFixture: it answers /api/v1/inventory/movements/ (filtered by the shop day of each
// movement, like the server) and its Excel export, and hands the rest on. Made-up movements on
// today, 2, 6, 20 and 70 days ago.
export function installMovementListFixture() {
  const qa = window.movementQA = { requests: [], downloads: [] };
  // A download is a click on a blob link: keep its name instead of saving a file.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickLink() {
    if (this.href.startsWith('blob:') && this.download) { qa.downloads.push(this.download); return undefined; }
    return click.call(this);
  };
  const shopDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(date);
  const daysAgo = days => new Date(Date.now() - days * 86400000);
  const kinds = [['kirim', 'in'], ['sotuv', 'out'], ['mijoz_qaytardi', 'in'], ['isrofgarchilik', 'out'], ['tenant_transfer_out', 'out']];
  const movements = [0, 2, 6, 20, 70].map((days, index) => ({
    id: 701 + index, product_variant: 51, product_name: `Tovar ${701 + index}`, variant_name: 'Standart', code: '', unit: 'dona',
    currency: 'UZS', type: kinds[index][0], direction: kinds[index][1], quantity: `${index + 2}.000`,
    cost_price: index === 0 ? '9000.00' : null, note: '', supplier: '', created_by: 41, created_by_name: 'session_test',
    created_at: daysAgo(days).toISOString(),
  }));
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    if (!path.startsWith('/api/v1/inventory/movements/')) return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    await new Promise(resolve => setTimeout(resolve, 15));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push({ path, params });
    if (path === '/api/v1/inventory/movements/export/') {
      return new Response(new Blob(['PK synthetic xlsx']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    if (params.date_from && params.date_to && params.date_from > params.date_to) return json({ date_to: ['Sana oralig‘i noto‘g‘ri.'] }, 400);
    const rows = movements.filter(row => {
      const day = shopDay(new Date(row.created_at));
      return (!params.date_from || day >= params.date_from) && (!params.date_to || day <= params.date_to)
        && (!params.type || row.type === params.type);
    });
    return json({ count: rows.length, next: null, previous: null, results: rows });
  };
}
