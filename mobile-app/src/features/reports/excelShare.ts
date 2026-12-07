import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Crypto from 'expo-crypto';
import { assertAuthScope, captureAuthScope, request } from '../../api/client';
import { EXCEL_MAX_BYTES, type ExcelFile } from './excelFile';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A server-made Excel file handed to the phone's share sheet under its own readable name. */
export async function shareServerExcel(userId: number, tenantId: number, excel: ExcelFile) {
  const scope = captureAuthScope(userId, tenantId); assertAuthScope(scope);
  if (!await Sharing.isAvailableAsync()) throw Error('Bu qurilmada faylni saqlash/ulashish oynasi mavjud emas.');
  const blob = await request<Blob>(excel.path, { responseType: 'blob' }); assertAuthScope(scope);
  if (blob.size < 1 || blob.size > EXCEL_MAX_BYTES) throw Error('Server Excel faylini tasdiqlamadi.');
  // RN's installed Blob implementation lacks browser Blob.arrayBuffer().
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(new Uint8Array(reader.result)) : reject(Error('Excel fayli o‘qilmadi.'));
    reader.onerror = () => reject(Error('Excel fayli o‘qilmadi.'));
    reader.onabort = () => reject(Error('Excel faylini o‘qish to‘xtatildi.'));
    reader.readAsArrayBuffer(blob);
  }); assertAuthScope(scope);
  // A folder of its own keeps the readable name without touching a file shared earlier.
  const folder = new Directory(Paths.cache, 'ilbi-excel-' + Crypto.randomUUID());
  const file = new File(folder, excel.fileName);
  let handedOff = false;
  try {
    folder.create(); file.create(); await file.write(bytes); assertAuthScope(scope);
    // Android can resolve the chooser before the receiving app reads its URI: keep the private cache copy.
    handedOff = true;
    await Sharing.shareAsync(file.uri, { mimeType: XLSX, dialogTitle: excel.dialogTitle, UTI: 'org.openxmlformats.spreadsheetml.sheet' });
    assertAuthScope(scope);
  } finally { if (!handedOff && folder.exists) folder.delete(); }
  return 'Faylni saqlash/ulashish oynasi yopildi. Saqlanganini tanlangan ilovadan tekshiring.';
}
