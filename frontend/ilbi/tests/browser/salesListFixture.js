// Synthetic sales list for tests/salesFilters.browser.mjs. Installed after installAuthFixture: it
// answers /api/v1/sales/ (filtered by the shop day of each sale, like the server) and the Excel
// export, and hands the rest on. Five made-up sales: today, yesterday, 3, 20 and 70 days ago.
export function installSalesListFixture() {
  const qa = window.salesQA = { requests: [], downloads: [] };
  // A download is a click on a blob link: keep its name instead of saving a file.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickLink() {
    if (this.href.startsWith('blob:') && this.download) { qa.downloads.push(this.download); return undefined; }
    return click.call(this);
  };
  const shopDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(date);
  const daysAgo = days => new Date(Date.now() - days * 86400000);
  const sales = [0, 1, 3, 20, 70].map((days, index) => {
    const id = 901 + index;
    const total = (index + 1) * 12500;
    return {
      id, receipt_number: `CHK-${id}`, public_token: `${'S'.repeat(40)}${id}`, created_at: daysAgo(days).toISOString(),
      counterparty: null, counterparty_name: null, currency: 'UZS', payment_type: index % 2 ? 'card' : 'cash', status: 'completed',
      total_amount: `${total}.00`, net_amount: `${total}.00`, subtotal_amount: `${total}.00`, tax_amount: '0.00', refunded_amount: '0.00',
      sold_by_name: 'Sessiya Sinov', store_name: 'Birinchi do‘kon', discount: null,
      receipt_snapshot: { version: 1, document_parties: { version: 1, cashier_name: 'Sessiya Sinov', customer_name: '', customer_phone: '', recipient_store_name: null } },
      items: [{ id: id * 10, product_name: 'Sut', product_variant_name: '1 l', unit: 'dona', quantity: '1.000', voided_quantity: '0.000',
        unit_price: `${total}.00`, total_price: `${total}.00`, tax_amount: '0.00', discount: null }],
    };
  });
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    if (!path.startsWith('/api/v1/sales/')) return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    await new Promise(resolve => setTimeout(resolve, 15));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push({ path, params });
    if (path === '/api/v1/sales/export/') {
      return new Response(new Blob(['PK synthetic xlsx']), { status: 200, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }
    if (path === '/api/v1/sales/') {
      if (params.date_from && params.date_to && params.date_from > params.date_to) return json({ detail: 'Boshlanish sanasi tugash sanasidan katta bo‘lmaydi.' }, 400);
      const rows = sales.filter(sale => {
        const day = shopDay(new Date(sale.created_at));
        return (!params.date_from || day >= params.date_from) && (!params.date_to || day <= params.date_to);
      });
      return json({ count: rows.length, next: null, previous: null, results: rows });
    }
    return json({ count: 0, next: null, previous: null, results: [] });
  };
}
