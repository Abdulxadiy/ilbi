import { ApiError } from '../api/errors';

type Product = { id: number; product_name: string; name: string; sku?: string; barcode?: string | null; unit?: string; stock_quantity?: number | string };
type Line = {
  id: number; product_variant: number; product_name: string; variant_name: string; sku: string; barcode: string | null; unit: string;
  quantity: string; counted_by: number | null; counted_by_name: string; counted_at: string | null; note: string; expected_quantity: string; difference: string;
};

/** Synthetic, opt-in design service only; never substitutes for a real stocktake response. */
export function createPreviewStocktake(products: Product[], actor: number) {
  const milli = (value: unknown) => {
    const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(String(value ?? '').trim());
    if (!match) throw new ApiError('Miqdor son bo‘lsin.', 400, { quantity: ['Miqdor son bo‘lsin.'] }, 0, 'HTTP_400');
    return BigInt(match[1]) * 1000n + BigInt((match[2] || '').padEnd(3, '0'));
  };
  const text = (units: bigint) => { const size = units < 0n ? -units : units; return `${units < 0n ? '-' : ''}${size / 1000n}.${(size % 1000n).toString().padStart(3, '0')}`; };
  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
  const page = <T,>(rows: T[], url: URL) => {
    const number = Number(url.searchParams.get('page') || 1), size = Number(url.searchParams.get('page_size') || 50);
    return { results: clone(rows.slice((number - 1) * size, number * size)), count: rows.length, next: number * size < rows.length ? '?page=' + (number + 1) : null };
  };
  const documents = [
    { id: 12, display_number: 'IN-000012', scope_label: 'Kategoriya: Oziq-ovqat', note: 'Oylik sanoq', completion_pending: false, created_by_name: 'Demo', created_at: '2026-12-05T09:00:00+05:00' },
    { id: 11, display_number: 'IN-000011', scope_label: 'Barcha tovarlar', note: '', completion_pending: true, created_by_name: 'Demo', created_at: '2026-12-04T18:20:00+05:00' },
  ];
  const lines = new Map<number, Line[]>(documents.map(document => [document.id, []]));
  const receipts = new Map<string, { fingerprint: string; result: Line }>();
  let nextLine = 500;
  const write = (documentId: number, product: Product, units: bigint, by: { id: number; name: string }, at: string) => {
    const rows = lines.get(documentId)!;
    let line = rows.find(row => row.product_variant === product.id);
    if (!line) {
      line = { id: nextLine++, product_variant: product.id, product_name: product.product_name, variant_name: product.name === 'Standart' ? '' : product.name, sku: product.sku || '', barcode: product.barcode || null, unit: product.unit || 'dona', quantity: '0.000', counted_by: null, counted_by_name: '', counted_at: null, note: '', expected_quantity: '0.000', difference: '0.000' };
      rows.push(line);
    }
    const expected = milli(product.stock_quantity ?? 0);
    Object.assign(line, { quantity: text(units), counted_by: by.id, counted_by_name: by.name, counted_at: at, expected_quantity: text(expected), difference: text(units - expected) });
    return line;
  };
  // Another counter has already counted two items in the open stocktake.
  write(12, products[1], 48000n, { id: 900002, name: 'Sardor' }, '2026-12-05T09:20:00+05:00');
  write(12, products[3], 50000n, { id: 900002, name: 'Sardor' }, '2026-12-05T09:24:00+05:00');

  return (url: URL, method: string, body: Record<string, unknown>) => {
    const path = url.pathname;
    if (method === 'GET' && path === '/inventory/documents/open-stocktakes/') return { handled: true, data: page(documents.map(document => ({ ...document, lines_count: lines.get(document.id)!.length })), url) };
    const route = /^\/inventory\/documents\/(\d+)\/counts\/(?:(\d+)\/)?$/.exec(path);
    if (!route) return { handled: false, data: null };
    const document = documents.find(row => row.id === Number(route[1]));
    if (!document) throw new ApiError('Demo inventarizatsiya topilmadi.', 404, { detail: 'Demo inventarizatsiya topilmadi.' }, 0, 'HTTP_404');
    const rows = lines.get(document.id)!;
    if (method === 'GET' && !route[2]) return { handled: true, data: page(url.searchParams.get('mine') === 'true' ? rows.filter(row => row.counted_by === actor) : rows, url) };
    if (document.completion_pending) throw new ApiError('Inventarizatsiya yakunlanmoqda: sanash to‘xtatilgan.', 409, { detail: 'Inventarizatsiya yakunlanmoqda: sanash to‘xtatilgan.' }, 0, 'HTTP_409');
    if (method === 'DELETE' && route[2]) {
      const index = rows.findIndex(row => row.id === Number(route[2]));
      if (index < 0 || rows[index].counted_by !== actor) throw new ApiError('Faqat o‘zingiz sanagan qatorni olib tashlay olasiz.', 403, { detail: 'Faqat o‘zingiz sanagan qatorni olib tashlay olasiz.' }, 0, 'HTTP_403');
      rows.splice(index, 1);
      return { handled: true, data: null };
    }
    if (method !== 'POST' || route[2]) return { handled: false, data: null };
    const key = String(body.idempotency_key || ''), fingerprint = JSON.stringify({ path, body }), previous = receipts.get(key);
    if (!key) throw Error('Demo sanoqning asl kaliti kerak.');
    if (previous) { if (previous.fingerprint !== fingerprint) throw Error('Demo kalit boshqa sanoq uchun ishlatilgan.'); return { handled: true, data: clone(previous.result) }; }
    const product = body.barcode != null ? products.find(row => row.barcode === String(body.barcode).trim()) : products.find(row => row.id === Number(body.product_variant_id));
    if (!product) throw new ApiError('Bu shtrix-kod bo‘yicha tovar topilmadi.', 404, { detail: 'Bu shtrix-kod bo‘yicha tovar topilmadi.', code: 'barcode_not_found' }, 0, 'HTTP_404');
    const before = rows.find(row => row.product_variant === product.id), counted = milli(body.quantity);
    const units = body.mode === 'add' ? milli(before?.quantity || '0') + counted : counted;
    const line = clone(write(document.id, product, units, { id: actor, name: 'Demo' }, new Date().toISOString()));
    receipts.set(key, { fingerprint, result: line });
    return { handled: true, data: line };
  };
}
