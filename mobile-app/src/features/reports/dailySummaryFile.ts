import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Crypto from 'expo-crypto';
import { assertAuthScope, captureAuthScope, request } from '../../api/client';
import { dailyFileName, dailySummaryPath, type DailyCurrency, type DailyRange } from './dailySummary';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_BYTES = 8 * 1024 * 1024;

/** The server's Excel file for these days, handed to the phone's share sheet under its own name. */
export async function shareDailySummary(userId: number, tenantId: number, range: DailyRange, currency: DailyCurrency) {
  const scope = captureAuthScope(userId, tenantId); assertAuthScope(scope);
  if (!await Sharing.isAvailableAsync()) throw Error('Bu qurilmada faylni saqlash/ulashish oynasi mavjud emas.');
  const blob = await request<Blob>(dailySummaryPath(range, currency, true), { responseType: 'blob' }); assertAuthScope(scope);
  if (blob.size < 1 || blob.size > MAX_BYTES) throw Error('Server hisobot faylini tasdiqlamadi.');
  // RN's installed Blob implementation lacks browser Blob.arrayBuffer().
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(new Uint8Array(reader.result)) : reject(Error('Hisobot fayli o‘qilmadi.'));
    reader.onerror = () => reject(Error('Hisobot fayli o‘qilmadi.'));
    reader.onabort = () => reject(Error('Hisobotni o‘qish to‘xtatildi.'));
    reader.readAsArrayBuffer(blob);
  }); assertAuthScope(scope);
  // A folder of its own keeps the readable name without touching a file shared earlier.
  const folder = new Directory(Paths.cache, 'ilbi-hisobot-' + Crypto.randomUUID());
  const file = new File(folder, dailyFileName(range, currency));
  let handedOff = false;
  try {
    folder.create(); file.create(); await file.write(bytes); assertAuthScope(scope);
    // Android can resolve the chooser before the receiving app reads its URI: keep the private cache copy.
    handedOff = true;
    await Sharing.shareAsync(file.uri, { mimeType: XLSX, dialogTitle: 'Kunma-kun hisobotni saqlash', UTI: 'org.openxmlformats.spreadsheetml.sheet' });
    assertAuthScope(scope);
  } finally { if (!handedOff && folder.exists) folder.delete(); }
  return 'Faylni saqlash/ulashish oynasi yopildi. Saqlanganini tanlangan ilovadan tekshiring.';
}
