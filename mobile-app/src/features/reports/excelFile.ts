// What the phone asks the server for when it shares an Excel file: the export path with the
// screen's own filters, the readable file name (the same as the web's) and the share sheet title.
export type ExcelFile = { path: string; fileName: string; dialogTitle: string };

/** Exports stop at 20 000 rows on the server; a file this big would be something else. */
export const EXCEL_MAX_BYTES = 16 * 1024 * 1024;

/** "?date_from=…&search=…" without empty values, in the given order. */
export function queryOf(params: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
  const text = query.toString();
  return text ? '?' + text : '';
}
