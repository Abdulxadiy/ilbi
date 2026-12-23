import { previewDays } from './previewDailySummary';

/** Synthetic period (monthly) report for the design preview, built from the same made-up days. */
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const PRODUCTS = [['Guruch “Lazer” 1 kg', 0.18, 'kg'], ['Kungaboqar yog‘i 1 L', 0.14, 'dona'], ['Shakar 1 kg', 0.11, 'kg'], ['Choy “Bahor” 100 g', 0.09, 'dona'], ['Un “Oliy nav” 2 kg', 0.08, 'dona']] as const;
const EXPENSES = [['Ijara', 0.55], ['Kommunal to‘lovlar', 0.25], ['Transport', 0.2]] as const;
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);
const share = (part: number, whole: number) => whole ? (part / whole).toFixed(4) : null;
const wholeMonth = (from: string, to: string) => from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7)
  && Number(to.slice(8, 10)) === new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).getUTCDate();

export function createPreviewPeriodReport() {
  return (url: URL, method: string): { handled: boolean; data?: unknown } => {
    if (method !== 'GET' || !url.pathname.startsWith('/analytics/period-report/')) return { handled: false };
    const from = url.searchParams.get('date_from') || '', to = url.searchParams.get('date_to') || '', currency = (url.searchParams.get('currency') || 'UZS').toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || !['UZS', 'USD'].includes(currency)) throw Object.assign(Error('Hisobot davri noto‘g‘ri.'), { status: 400 });
    if (url.pathname === '/analytics/period-report/export/') {
      return { handled: true, data: new Blob(['ILBI design preview: synthetic period report'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) };
    }
    const { totals } = previewDays(from, to, currency);
    const n = (key: string) => Number(totals[key]);
    const sales = n('sales'), receipts = n('receipts');
    const row = (key: string, label: string, value: unknown, note = '', kind = 'money') => ({ key, label, value, kind, note });
    const overview = [
      { key: 'sales', title: 'Savdo va cheklar', rows: [
        row('sales', 'Savdo', money(sales), 'Qaytarilgan tovarlarsiz, chegirmadan keyin.'), row('receipts', 'Cheklar soni', receipts, '', 'count'),
        row('average', 'O‘rtacha chek', money(receipts ? sales / receipts : 0), 'Savdo ÷ cheklar soni.'), row('returned', 'Qaytarildi', money(n('returned'))),
        row('discount', 'Chegirma', money(n('discount'))), row('debt_collected', 'Qaytgan qarz', money(n('debt_collected'))),
      ] },
      { key: 'profit', title: 'Foyda', rows: [
        row('gross_profit', 'Yalpi foyda', money(n('gross_profit')), 'Savdo (QQSsiz) − sotilgan tovar tannarxi.'), row('margin', 'Marja', share(n('gross_profit'), sales), 'Yalpi foyda ÷ Savdo.', 'percent'),
        row('expenses', 'Xarajat', money(n('expenses'))), row('salaries', 'Ish haqi to‘landi', money(n('salaries'))), row('write_offs', 'Hisobdan chiqarildi', money(n('write_offs'))),
        row('net_profit', 'Sof foyda', money(n('net_profit')), 'Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi.'),
      ] },
      { key: 'payments', title: 'To‘lov turlari', rows: [['cash', 'Naqd'], ['card', 'Karta'], ['debt', 'Nasiya']].map(([key, label]) => row(key, label, money(n(key)), share(n(key), sales) ? (Number(share(n(key), sales)) * 100).toFixed(1).replace('.', ',') + '%' : '')) },
      { key: 'stock', title: 'Ombor va ta’minotchilar', rows: [
        row('intake', 'Kirim (tannarx)', money(n('intake'))), row('supplier_returns', 'Ta’minotchiga qaytarildi', money(n('supplier_returns'))), row('supplier_paid', 'Ta’minotchiga to‘landi', money(n('supplier_paid'))),
      ] },
      ...(sales ? [{ key: 'top_products', title: 'Eng ko‘p savdo bo‘lgan 5 tovar', rows: PRODUCTS.map(([name, part, unit], index) => row('product-' + index, name, money(sales * part), 'Sotildi: ' + Math.round(sales * part / 18000) + ' ' + unit)) }] : []),
      ...(n('expenses') ? [{ key: 'expense_kinds', title: 'Xarajatlar turlari bo‘yicha', rows: EXPENSES.map(([name, part], index) => row('expense-' + index, name, money(n('expenses') * part), (index + 2) + ' ta yozuv')) }] : []),
    ];
    const title = wholeMonth(from, to) ? 'Oylik hisobot: ' + MONTHS[Number(from.slice(5, 7)) - 1] + ' ' + from.slice(0, 4) : 'Davr hisoboti';
    return { handled: true, data: { currency, date_from: from, date_to: to, title, totals, overview, products: [], products_count: sales ? 48 : 0, categories: [], sellers: [], payments: [], expense_kinds: [], notes: [], _preview: true } };
  };
}
