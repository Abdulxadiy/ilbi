// Day-by-day summary report (F-27): periods, columns and the file name, kept apart from the
// page so they can be tested without a browser. Day keys are "YYYY-MM-DD" shop days.

export const MAX_REPORT_DAYS = 366;

export const PERIOD_PRESETS = [
  { value: 'today', label: 'Bugun' },
  { value: 'week', label: '7 kun' },
  { value: 'month', label: 'Shu oy' },
  { value: 'last_month', label: 'O‘tgan oy' },
  { value: 'year', label: 'Shu yil' },
];

// Column groups in the order a shop reads its day. The Excel headers say the same, with
// "(tannarx)" on the columns counted at cost.
export const COLUMN_GROUPS = [
  {
    title: 'Ombor',
    columns: [
      { key: 'intake', label: 'Kirim (tannarx)' },
      { key: 'supplier_returns', label: 'Ta’minotchiga qaytarildi' },
      { key: 'supplier_paid', label: 'Ta’minotchiga to‘landi' },
    ],
  },
  {
    title: 'Savdo',
    columns: [
      { key: 'receipts', label: 'Cheklar', count: true },
      { key: 'sales', label: 'Savdo' },
      { key: 'returned', label: 'Qaytarildi' },
      { key: 'cash', label: 'Naqd' },
      { key: 'card', label: 'Karta' },
      { key: 'debt', label: 'Nasiya' },
      { key: 'debt_collected', label: 'Qaytgan qarz' },
      { key: 'discount', label: 'Chegirma' },
    ],
  },
  {
    title: 'Natija',
    columns: [
      { key: 'gross_profit', label: 'Yalpi foyda' },
      { key: 'expenses', label: 'Xarajat' },
      { key: 'write_offs', label: 'Hisobdan chiqarildi' },
      { key: 'net_profit', label: 'Sof foyda', strong: true },
    ],
  },
];

export const REPORT_COLUMNS = COLUMN_GROUPS.flatMap(group => group.columns);

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function utcDay(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/** The days of a preset, counted from the shop's today. */
export function presetRange(preset, todayKey) {
  const today = utcDay(todayKey);
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  switch (preset) {
    case 'today':
      return { dateFrom: todayKey, dateTo: todayKey };
    case 'week':
      return { dateFrom: dayKey(new Date(today.getTime() - 6 * 86400000)), dateTo: todayKey };
    case 'last_month':
      return {
        dateFrom: dayKey(new Date(Date.UTC(year, month - 1, 1))),
        dateTo: dayKey(new Date(Date.UTC(year, month, 0))),
      };
    case 'year':
      return { dateFrom: `${year}-01-01`, dateTo: todayKey };
    case 'month':
    default:
      return { dateFrom: `${todayKey.slice(0, 8)}01`, dateTo: todayKey };
  }
}

/** The preset that gives exactly these days, or '' for a period picked by hand. */
export function presetOf(dateFrom, dateTo, todayKey) {
  const found = PERIOD_PRESETS.find(({ value }) => {
    const range = presetRange(value, todayKey);
    return range.dateFrom === dateFrom && range.dateTo === dateTo;
  });
  return found ? found.value : '';
}

/** Why the period cannot be asked for, in Uzbek; '' when it can. */
export function periodProblem(dateFrom, dateTo) {
  const pattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!pattern.test(dateFrom || '') || !pattern.test(dateTo || '')) return 'Ikkala sanani ham tanlang.';
  if (dateFrom > dateTo) return 'Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.';
  const days = Math.round((utcDay(dateTo) - utcDay(dateFrom)) / 86400000) + 1;
  if (days > MAX_REPORT_DAYS) return `Hisobot oralig‘i ko‘pi bilan ${MAX_REPORT_DAYS} kun bo‘lishi mumkin.`;
  return '';
}

/** Days on which anything happened. */
export function activeDays(days) {
  return (days || []).filter(day => REPORT_COLUMNS.some(({ key }) => Number(day[key]) !== 0));
}

export function reportFileName(dateFrom, dateTo, currency) {
  return `ilbi-kunlik-hisobot-${dateFrom}-${dateTo}-${currency}.xlsx`;
}
