// Synthetic archive of the previous program's receipts for tests/legacySales.browser.mjs. Installed
// after installAuthFixture: it answers /api/v1/sales/legacy-sales/ (list with the search, currency and
// "returned" filters and their totals), one receipt, and the file import; the rest goes on.
export function installLegacySalesFixture() {
  const qa = window.legacyQA = { requests: [], imported: [] };
  const sales = [
    { id: 2, number: '1002', sold_at: '2025-03-04T10:15:00+05:00', cashier: 'Kassir 1', customer: 'Dilnoza', cashbox: 'Kassa 1', shift: '77',
      currency: 'UZS', total: '150000.00', discount: '5000.00', returned_amount: '40000.00', source_id: 's-2', note: '',
      items: [
        { name: 'Zaryadka 20W', barcode: '4801', unit: 'dona', quantity: '2', price: '45000.00', discount: '5000.00', total: '85000.00', currency: 'UZS', returned_quantity: '1' },
        { name: 'Chexol', barcode: '4802', unit: 'dona', quantity: '1', price: '65000.00', discount: '0.00', total: '65000.00', currency: 'UZS', returned_quantity: '0' },
      ],
      payments: [{ type: 'cash', amount_in: '160000.00', amount_out: '10000.00', purpose: '' }] },
    { id: 1, number: '1001', sold_at: '2024-11-20T18:40:00+05:00', cashier: 'Kassir 2', customer: '', cashbox: '', shift: '',
      currency: 'USD', total: '120.00', discount: '0.00', returned_amount: '0.00', source_id: 's-1', note: '',
      items: [{ name: 'Telefon A15', barcode: '4803', unit: 'dona', quantity: '1', price: '120.00', discount: '0.00', total: '120.00', currency: 'USD', returned_quantity: '0' }],
      payments: [{ type: 'card', amount_in: '120.00', amount_out: '0.00', purpose: '' }] },
  ];
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname;
    if (!path.startsWith('/api/v1/sales/legacy-sales/')) return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    qa.requests.push({ path, method: options.method || 'GET', params });
    await new Promise(resolve => setTimeout(resolve, 15));
    if (path.endsWith('/import/')) {
      const { receipts } = JSON.parse(options.body);
      qa.imported.push(receipts.length);
      return json({ added: receipts.length, skipped: 0, total: receipts.length }, 201);
    }
    const one = path.match(/\/legacy-sales\/(\d+)\/$/);
    if (one) return json(sales.find(sale => sale.id === Number(one[1])));
    const found = sales.filter(sale => (!params.currency || sale.currency === params.currency)
      && (!params.returned || Number(sale.returned_amount) > 0)
      && (!params.search || sale.items.some(item => item.name.toLowerCase().includes(params.search.toLowerCase()))));
    const totals = ['UZS', 'USD'].map(currency => {
      const own = found.filter(sale => sale.currency === currency);
      if (!own.length) return null;
      const sum = key => own.reduce((total, sale) => total + Number(sale[key]), 0).toFixed(2);
      return { currency, count: own.length, total: sum('total'), returned: sum('returned_amount'), returns_count: own.filter(sale => Number(sale.returned_amount) > 0).length };
    }).filter(Boolean);
    const results = found.map(({ items, payments: _payments, source_id: _sourceId, note: _note, ...row }) => ({ ...row, items_count: items.length }));
    return json({ count: found.length, results, summary: { count: found.length, totals, first: found.at(-1)?.sold_at ?? null, last: found[0]?.sold_at ?? null } });
  };
}
