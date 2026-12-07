import { rangeFileName, rangeLabel, type DayRange } from '../../domain/dateRange';
import type { ExcelFile } from '../reports/excelFile';
import { saleStatuses } from './model';

const PAYMENTS: Record<string, string> = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya', mixed: 'Aralash' };

/**
 * The owner's sales Excel from the list's own query (search, filters and days, never the page):
 * one row per receipt, or with `lines` one row per receipt line. File names are the web's.
 */
export function salesExcel(listParams: URLSearchParams, range: DayRange, lines: boolean): ExcelFile {
  const query = new URLSearchParams();
  listParams.forEach((value, key) => { if (value && key !== 'page' && key !== 'page_size') query.set(key, value); });
  if (lines) query.set('lines', '1');
  const text = query.toString();
  return {
    path: '/sales/export/' + (text ? '?' + text : ''),
    fileName: rangeFileName(lines ? 'ilbi-savdolar-tovarlar' : 'ilbi-savdolar', range),
    dialogTitle: lines ? 'Savdolar tovarlar bilan (Excel)' : 'Savdolar (Excel)',
  };
}

/** "Sana: 01.12.2026 – 06.12.2026; To‘lov: Naqd; Valyuta: UZS va USD": what the file will hold. */
export function salesFilterSummary(filters: { query: string; range: DayRange; status: string; payment_type: string; currency: string; counterparty_name: string }): string {
  return [
    'Sana: ' + rangeLabel(filters.range),
    filters.status ? 'Holat: ' + (saleStatuses[filters.status as keyof typeof saleStatuses] || filters.status) : '',
    filters.payment_type ? 'To‘lov: ' + (PAYMENTS[filters.payment_type] || filters.payment_type) : '',
    'Valyuta: ' + (filters.currency || 'UZS va USD'),
    filters.counterparty_name ? 'Mijoz: ' + filters.counterparty_name : '',
    filters.query ? 'Qidiruv: “' + filters.query + '”' : '',
  ].filter(Boolean).join('; ');
}
