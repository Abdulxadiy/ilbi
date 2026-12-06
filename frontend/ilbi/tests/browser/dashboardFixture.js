// Synthetic dashboard API for tests/dateFilters.browser.mjs. Installed after installAuthFixture:
// it answers /analytics/dashboard/ and the fast work desk's /workspace/overview/, and hands the
// rest on. Like the server it accepts the four
// built-in periods or "custom" with both dates (start not after end, at most 731 days), and
// answers one chart row per day of the range; the figures come from a made-up sample shop.
export function installDashboardFixture() {
  const qa = window.dashboardQA = { requests: [] };
  const TEMPLATE = {"kpi":{"total_revenue_uzs":"878650.00","total_revenue_usd":"52.50","real_revenue_uzs":"878650.00","real_revenue_usd":"52.50","cash_revenue_uzs":"458650.00","cash_revenue_usd":"35.00","card_revenue_uzs":"345000.00","card_revenue_usd":"17.50","total_sales_uzs":"946750.00","total_sales_usd":"56.00","debt_sales_uzs":"143100.00","debt_sales_usd":"3.50","debt_sales_count":9,"collected_debt_uzs":"75000.00","collected_debt_usd":"0.00","collected_debt_count":3,"net_profit_uzs":"237750.00","net_profit_usd":"36.80","total_cost_uzs":"709000.00","total_cost_usd":"19.20","prev_net_profit_uzs":"0.00","prev_net_profit_usd":"0.00","total_debt_uzs":"277000.00","total_debt_usd":"0.00","sales_count":45,"average_check_uzs":"25587.84","average_check_usd":"7.00","debtors_count":2,"total_customers_count":2,"inventory_cost_value_uzs":"8160000.00","inventory_retail_value_uzs":"11040000.00","inventory_cost_value_usd":"192.00","inventory_retail_value_usd":"560.00","inventory_total_qty":"960","inventory_variants_count":6,"all_time_profit_uzs":"237750.00","all_time_profit_usd":"36.80","all_time_sales_uzs":"946750.00","all_time_sales_usd":"56.00","all_time_sales_count":45},"store_overview":{"total_debt_uzs":"277000.00","total_debt_usd":"0.00","debtors_count":2,"total_customers_count":2,"inventory_cost_value_uzs":"8160000.00","inventory_retail_value_uzs":"11040000.00","inventory_cost_value_usd":"192.00","inventory_retail_value_usd":"560.00","inventory_total_qty":"960","inventory_variants_count":6,"all_time_profit_uzs":"237750.00","all_time_profit_usd":"36.80","all_time_sales_uzs":"946750.00","all_time_sales_usd":"56.00","all_time_sales_count":45},"total_revenue_uzs":"878650.00","total_revenue_usd":"52.50","real_revenue_uzs":"878650.00","real_revenue_usd":"52.50","cash_revenue_uzs":"458650.00","cash_revenue_usd":"35.00","card_revenue_uzs":"345000.00","card_revenue_usd":"17.50","total_sales_uzs":"946750.00","total_sales_usd":"56.00","debt_sales_uzs":"143100.00","debt_sales_usd":"3.50","debt_sales_count":9,"collected_debt_uzs":"75000.00","collected_debt_usd":"0.00","collected_debt_count":3,"net_profit_uzs":"237750.00","net_profit_usd":"36.80","total_cost_uzs":"709000.00","total_cost_usd":"19.20","prev_net_profit_uzs":"0.00","prev_net_profit_usd":"0.00","total_debt_uzs":"277000.00","total_debt_usd":"0.00","sales_count":45,"average_check_uzs":"25587.84","average_check_usd":"7.00","top_products":[{"name":"Choy 100 g (Standart)","product_name":"Choy 100 g (Standart)","sku":"000003","quantity_sold":"15.000","total_quantity":"15.000","cash_quantity":"12.000","debt_quantity":"3.000","revenue":"309750.00","total_revenue_uzs":"309750.00","cash_revenue":"248850.00","debt_revenue":"60900.00","profit":"84750.00","currency":"UZS"},{"name":"Guruch 1 kg (Standart)","product_name":"Guruch 1 kg (Standart)","sku":"000002","quantity_sold":"13.000","total_quantity":"13.000","cash_quantity":"12.000","debt_quantity":"1.000","revenue":"231300.00","total_revenue_uzs":"231300.00","cash_revenue":"213300.00","debt_revenue":"18000.00","profit":"49300.00","currency":"UZS"},{"name":"Coca-Cola 1.5 l (Standart)","product_name":"Coca-Cola 1.5 l (Standart)","sku":"000004","quantity_sold":"14.000","total_quantity":"14.000","cash_quantity":"11.000","debt_quantity":"3.000","revenue":"192500.00","total_revenue_uzs":"192500.00","cash_revenue":"151900.00","debt_revenue":"40600.00","profit":"52500.00","currency":"UZS"},{"name":"Sut 1 l (Standart)","product_name":"Sut 1 l (Standart)","sku":"000000","quantity_sold":"13.000","total_quantity":"13.000","cash_quantity":"12.000","debt_quantity":"1.000","revenue":"154200.00","total_revenue_uzs":"154200.00","cash_revenue":"142200.00","debt_revenue":"12000.00","profit":"37200.00","currency":"UZS"},{"name":"Non (Standart)","product_name":"Non (Standart)","sku":"000001","quantity_sold":"15.000","total_quantity":"15.000","cash_quantity":"12.000","debt_quantity":"3.000","revenue":"59000.00","total_revenue_uzs":"59000.00","cash_revenue":"47400.00","debt_revenue":"11600.00","profit":"14000.00","currency":"UZS"},{"name":"Himoya oynasi Redmi 12 (Standart)","product_name":"Himoya oynasi Redmi 12 (Standart)","sku":"000005","quantity_sold":"16.000","total_quantity":"16.000","cash_quantity":"15.000","debt_quantity":"1.000","revenue":"56.00","total_revenue_uzs":"56.00","cash_revenue":"52.50","debt_revenue":"3.50","profit":"36.80","currency":"USD"}],"payment_methods":{"cash":{"count":24,"amount_uzs":"458650.00","amount_usd":"35.00"},"card":{"count":12,"amount_uzs":"345000.00","amount_usd":"17.50"},"debt":{"count":9,"amount_uzs":"143100.00","amount_usd":"3.50"},"debt_collection":{"count":3,"amount_uzs":"75000.00","amount_usd":"0.00"}},"payment_methods_list":[{"method":"CASH","count":24,"total_uzs":"458650.00","total_usd":"35.00"},{"method":"CARD","count":12,"total_uzs":"345000.00","total_usd":"17.50"},{"method":"DEBT","count":9,"total_uzs":"143100.00","total_usd":"3.50"},{"method":"DEBT_COLLECTION","count":3,"total_uzs":"75000.00","total_usd":"0.00"}],"cashiers_leaderboard":[{"name":"Dilnoza Karimova","cashier_name":"Dilnoza Karimova","sales_count":24,"debt_count":0,"total_sales_count":24,"total_amount_uzs":"458650.00","total_revenue_uzs":"458650.00","revenue_uzs":"458650.00","revenue_usd":"35.00","debt_amount_uzs":"0.00","debt_amount_usd":"0.00","total_amount_usd":"35.00"},{"name":"Jasur Rahimov","cashier_name":"Jasur Rahimov","sales_count":21,"debt_count":9,"total_sales_count":21,"total_amount_uzs":"488100.00","total_revenue_uzs":"345000.00","revenue_uzs":"345000.00","revenue_usd":"17.50","debt_amount_uzs":"143100.00","debt_amount_usd":"3.50","total_amount_usd":"21.00"}]};
  const utc = key => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
  const day = at => new Date(at).toISOString().slice(0, 10);
  const shopToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    if (url.pathname === '/api/v1/workspace/overview/') {
      // The fast work desk's own panel: a few recent sales of the same sample shop.
      const now = Date.now();
      const sale = (id, minutes, receipt, customer, amount, status, cashier) => ({
        id, created_at: new Date(now - minutes * 60000).toISOString(), receipt_number: receipt, customer,
        total_amount: amount, currency: 'UZS', status, cashier,
      });
      return new Response(JSON.stringify({ low_stock_count: 2, low_stock_threshold: 5, recent_sales: [
        sale(9045, 12, 'CHK-0045', 'Mijozsiz', '48500.00', 'Yakunlangan', 'Dilnoza Karimova'),
        sale(9044, 38, 'CHK-0044', 'Anvar Do‘kon', '120000.00', 'Nasiya', 'Jasur Rahimov'),
        sale(9043, 71, 'CHK-0043', 'Mijozsiz', '23000.00', 'Yakunlangan', 'Dilnoza Karimova'),
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname !== '/api/v1/analytics/dashboard/') return previous(input, options);
    const params = Object.fromEntries(url.searchParams);
    await new Promise(resolve => setTimeout(resolve, 20));
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    qa.requests.push(params);
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const refuse = message => json({ error: { code: 'invalid_parameters', message } }, 400);
    const today = shopToday();
    let from, to;
    if (params.period === 'today') { from = to = today; }
    else if (params.period === 'this_week') { from = day(utc(today) - 6 * 86400000); to = today; }
    else if (params.period === 'this_month') { from = `${today.slice(0, 8)}01`; to = today; }
    else if (params.period === 'this_year') { from = `${today.slice(0, 4)}-01-01`; to = today; }
    else if (params.period === 'custom') {
      from = params.start_date; to = params.end_date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return refuse('custom davr uchun start_date va end_date kiritilishi shart.');
      if (from > to) return refuse("start_date end_date dan katta bo'lishi mumkin emas.");
      if ((utc(to) - utc(from)) / 86400000 + 1 > 731) return refuse('Hisobot oralig‘i ko‘pi bilan 731 kun (2 yil) bo‘lishi mumkin.');
    } else return refuse(`Noto'g'ri period: ${params.period}.`);
    const chart = [];
    for (let at = utc(from); at <= utc(to); at += 86400000) {
      const n = Math.round((at - utc(from)) / 86400000);
      const sales = Math.round(150000 + 45000 * Math.sin(n / 9) + 12000 * Math.sin(n / 2.5));
      chart.push({
        date: day(at), revenue_uzs: (sales * 0.85).toFixed(2), revenue_usd: '0.00', debt_sales_uzs: (sales * 0.15).toFixed(2),
        debt_sales_usd: '0.00', total_sales_uzs: sales.toFixed(2), total_sales_usd: '0.00', profit_uzs: (sales * 0.24).toFixed(2),
        profit_usd: '0.00', prev_profit_uzs: (sales * 0.2).toFixed(2), prev_profit_usd: '0.00', prev_date: '', sales_count: 6 + n % 5, debt_count: 1,
      });
    }
    return json({ ...TEMPLATE, period: params.period, start_date: `${from} 00:00:00`, end_date: `${to} 23:59:59`, sales_chart: chart });
  };
}
