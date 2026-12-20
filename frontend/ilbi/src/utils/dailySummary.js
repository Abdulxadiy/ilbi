// Day-by-day summary report (F-27): periods, columns and the file name, kept apart from the
// page so they can be tested without a browser. Day keys are "YYYY-MM-DD" shop days.

import { RANGE_PRESETS, presetOf as rangePresetOf, presetRange, rangeProblem } from './dateRange.js';

export const MAX_REPORT_DAYS = 366;

// The same presets as every other date filter in ILBI.
export const PERIOD_PRESETS = RANGE_PRESETS;
export { presetRange };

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
      { key: 'bonus', label: 'Bonus bilan' },
      { key: 'debt_collected', label: 'Qaytgan qarz' },
      { key: 'discount', label: 'Chegirma' },
      { key: 'promotion', label: 'Aksiya' },
    ],
  },
  {
    title: 'Natija',
    columns: [
      { key: 'gross_profit', label: 'Yalpi foyda' },
      { key: 'expenses', label: 'Xarajat' },
      { key: 'salaries', label: 'Ish haqi' },
      { key: 'write_offs', label: 'Hisobdan chiqarildi' },
      { key: 'net_profit', label: 'Sof foyda', strong: true },
    ],
  },
];

export const REPORT_COLUMNS = COLUMN_GROUPS.flatMap(group => group.columns);

/** The preset that gives exactly these days, or '' for a period picked by hand. */
export function presetOf(dateFrom, dateTo, todayKey) {
  return rangePresetOf(dateFrom, dateTo, todayKey, PERIOD_PRESETS);
}

/** Why the period cannot be asked for, in Uzbek; '' when it can. */
export function periodProblem(dateFrom, dateTo) {
  return rangeProblem(dateFrom, dateTo, { maxDays: MAX_REPORT_DAYS });
}

/** Days on which anything happened. A figure the server did not send counts as nothing. */
export function activeDays(days) {
  return (days || []).filter(day => REPORT_COLUMNS.some(({ key }) => {
    const value = Number(day[key]);
    return Number.isFinite(value) && value !== 0;
  }));
}

export function reportFileName(dateFrom, dateTo, currency) {
  return `ilbi-kunlik-hisobot-${dateFrom}-${dateTo}-${currency}.xlsx`;
}
