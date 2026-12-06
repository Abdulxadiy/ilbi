import { assertAuthScope, captureAuthScope, request } from '../../api/client';
import { EXCEL_MAX_BYTES, type ExcelFile } from './excelFile';

/** In a browser the server's Excel file is a plain download. */
export async function shareServerExcel(userId: number, tenantId: number, excel: ExcelFile) {
  const scope = captureAuthScope(userId, tenantId); assertAuthScope(scope);
  const blob = await request<Blob>(excel.path, { responseType: 'blob' }); assertAuthScope(scope);
  if (blob.size < 1 || blob.size > EXCEL_MAX_BYTES) throw Error('Server Excel faylini tasdiqlamadi.');
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = excel.fileName; document.body.appendChild(anchor);
  try { assertAuthScope(scope); anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  return 'Excel faylini yuklash boshlandi. Saqlanganini brauzer yuklamalaridan tekshiring.';
}
