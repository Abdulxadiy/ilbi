/** Synthetic day-by-day report (F-27) for the design preview. Every figure is made up from the day's number. */
const KEYS = ['intake', 'supplier_returns', 'supplier_paid', 'sales', 'returned', 'cash', 'card', 'debt', 'debt_collected', 'discount', 'gross_profit', 'expenses', 'salaries', 'write_offs'] as const;
const NOTES = [
  { label: 'Savdo', text: 'Kun ichidagi cheklar summasi, keyin qaytarilgan tovarlarsiz. Bosh sahifadagi savdo bilan bir xil hisoblanadi.' },
  { label: 'Xarajat', text: 'Kassa chiqimlari. Ta’minotchiga to‘lovlar bu yerga kirmaydi: ular alohida ustunda.' },
  { label: 'Sof foyda', text: 'Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi.' },
];
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);
const utc = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));

function row(key: string, currency: string) {
  const day = Number(key.slice(8, 10)), scale = currency === 'USD' ? 1 / 12800 : 1;
  const values: Record<string, number> = Object.fromEntries(KEYS.map(name => [name, 0]));
  let receipts = 0;
  if (day % 4 !== 0) {
    const sales = (1200000 + day * 85000) * scale;
    receipts = currency === 'USD' ? Math.ceil(day / 10) : 20 + day;
    Object.assign(values, { sales, cash: sales * 0.55, card: sales * 0.3, debt: sales * 0.15, gross_profit: sales * 0.22,
      returned: day % 5 === 0 ? 45000 * scale : 0, debt_collected: day % 2 ? 150000 * scale : 0, discount: day % 3 === 0 ? 27000 * scale : 0,
      expenses: (day % 7 === 1 ? 350000 : 60000) * scale, write_offs: day % 6 === 2 ? 38000 * scale : 0 });
  }
  if (day === 5 || day === 20) values.salaries = 900000 * scale;
  if (day % 3 === 1) values.intake = 2400000 * scale;
  if (day % 10 === 3) values.supplier_returns = 120000 * scale;
  if (day % 3 === 2) values.supplier_paid = 1800000 * scale;
  const out: Record<string, string | number> = { date: key, receipts, ...Object.fromEntries(KEYS.map(name => [name, money(values[name])])) };
  out.net_profit = money(Number(out.gross_profit) - Number(out.expenses) - Number(out.salaries) - Number(out.write_offs));
  return out;
}

/** The synthetic days of a range with their totals; the dashboard and the period report preview reuse them. */
export function previewDays(from: string, to: string, currency: string) {
  const days = [];
  for (let at = utc(from); at <= utc(to); at += 86400000) days.push(row(new Date(at).toISOString().slice(0, 10), currency));
  const totals: Record<string, string | number> = { receipts: days.reduce((sum, day) => sum + Number(day.receipts), 0) };
  for (const name of [...KEYS, 'net_profit']) totals[name] = money(days.reduce((sum, day) => sum + Number(day[name]), 0));
  return { days, totals };
}

export function createPreviewDailySummary() {
  return (url: URL, method: string): { handled: boolean; data?: unknown } => {
    if (method !== 'GET' || !url.pathname.startsWith('/analytics/daily-summary/')) return { handled: false };
    const from = url.searchParams.get('date_from') || '', to = url.searchParams.get('date_to') || '', currency = (url.searchParams.get('currency') || 'UZS').toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || !['UZS', 'USD'].includes(currency)) throw Object.assign(Error('Hisobot davri noto‘g‘ri.'), { status: 400 });
    if (url.pathname === '/analytics/daily-summary/export/') {
      return { handled: true, data: new Blob(['ILBI design preview: synthetic report'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) };
    }
    const { days, totals } = previewDays(from, to, currency);
    return { handled: true, data: { currency, date_from: from, date_to: to, days, totals, notes: NOTES, _preview: true } };
  };
}
