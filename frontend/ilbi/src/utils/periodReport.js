// The period (monthly) report on /reports: names and numbers shared by the page and its tests.
import { formatDate, formatNumber } from './displayFormat.js';

/** A shop day key ("2026-12-06") as the app writes dates. */
export const dayDate = key => formatDate(`${key}T12:00:00Z`);

export const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** True when the range is one whole calendar month (the server then calls it a monthly report). */
export function isWholeMonth(dateFrom, dateTo) {
  if (!dateFrom || !dateTo || dateFrom.slice(0, 7) !== dateTo.slice(0, 7) || !dateFrom.endsWith('-01')) return false;
  const [year, month, day] = dateTo.split('-').map(Number);
  return day === daysInMonth(year, month);
}

/** The same name the server gives the workbook. */
export function periodReportFileName(dateFrom, dateTo, currency) {
  return isWholeMonth(dateFrom, dateTo)
    ? `ilbi-oylik-hisobot-${dateFrom.slice(0, 7)}-${currency}.xlsx`
    : `ilbi-davr-hisoboti-${dateFrom}-${dateTo}-${currency}.xlsx`;
}

/** A share sent as a fraction ("0.2345") read as a percent ("23,5%"); a dash when there is none. */
export function percentText(share) {
  if (share === null || share === undefined || share === '') return '—';
  return `${formatNumber(Number(share) * 100, 1, 1)}%`;
}

/** Sold quantity without trailing zeros: "15", "1,25". */
export function quantityText(value) {
  return formatNumber(value, 3, 0);
}
