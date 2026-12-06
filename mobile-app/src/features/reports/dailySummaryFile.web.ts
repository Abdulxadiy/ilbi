import { assertAuthScope, captureAuthScope, request } from '../../api/client';
import { dailyFileName, dailySummaryPath, type DailyCurrency, type DailyRange } from './dailySummary';

const MAX_BYTES = 8 * 1024 * 1024;

/** In a browser the server's Excel file is a plain download. */
export async function shareDailySummary(userId: number, tenantId: number, range: DailyRange, currency: DailyCurrency) {
  const scope = captureAuthScope(userId, tenantId); assertAuthScope(scope);
  const blob = await request<Blob>(dailySummaryPath(range, currency, true), { responseType: 'blob' }); assertAuthScope(scope);
  if (blob.size < 1 || blob.size > MAX_BYTES) throw Error('Server hisobot faylini tasdiqlamadi.');
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = dailyFileName(range, currency); document.body.appendChild(anchor);
  try { assertAuthScope(scope); anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  return 'Hisobotni yuklash boshlandi. Saqlanganini brauzer yuklamalaridan tekshiring.';
}
