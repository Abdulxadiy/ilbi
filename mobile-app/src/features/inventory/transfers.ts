import type { UserProfile } from '../auth/AuthContext';
import { positiveId, requiredDecimal } from '../reports/model';
import { quantityMilli } from '../../domain/quantity';

/**
 * Goods moved between the owner's shops (filiallar), as the server reports them. Every
 * transfer waits until the receiving shop presses "Qabul qilish"; old ones that moved at once
 * (delivered_owner) read as received.
 */
export const transferStatusLabels: Record<string, string> = {
  pending: 'Yo‘lda', delivered: 'Qabul qilindi', delivered_owner: 'Qabul qilindi', discrepancy: 'Tafovut bor', closed: 'Tafovut yopilgan',
};

export type TransferItem = {
  id: number; source_product_name: string; source_variant_name: string; unit?: string;
  quantity_sent: string; quantity_received: string; quantity_returned: string; quantity_return_in_transit: string;
  discrepancy_reason?: string; destination_variant?: number | null; destination_category?: number | null;
};
export type TransferRow = {
  id: number; kind: 'internal' | 'return'; status: string; source_tenant: number; destination_tenant: number;
  source_tenant_name: string; destination_tenant_name: string; sent_at: string; received_at?: string | null; note?: string;
  created_by_name?: string; received_by_name?: string; discrepancy_resolution?: string; items: TransferItem[];
};

export function transferRow(value: any): TransferRow {
  if (!value || !Array.isArray(value.items) || !Object.hasOwn(transferStatusLabels, value.status) || !['internal', 'return'].includes(value.kind)) throw Error('Transfer yozuvi tasdiqlanmadi.');
  const row = { ...value, id: positiveId(value.id), source_tenant: positiveId(value.source_tenant), destination_tenant: positiveId(value.destination_tenant) };
  row.items = value.items.map((item: any) => ({ ...item, id: positiveId(item.id), quantity_sent: requiredDecimal(item.quantity_sent), quantity_received: requiredDecimal(item.quantity_received), quantity_returned: requiredDecimal(item.quantity_returned), quantity_return_in_transit: requiredDecimal(item.quantity_return_in_transit) }));
  return row;
}

type Choice = { id: number; name: string };
export type TransferOptions = { categories: Choice[]; targets: Choice[] };
export function parseTransferOptions(value: any): TransferOptions {
  if (!value || !Array.isArray(value.categories) || !Array.isArray(value.targets)) throw Error('Transfer tanlovlari tasdiqlanmadi.');
  for (const item of [...value.categories, ...value.targets]) if (!Number.isSafeInteger(item.id) || item.id < 1 || typeof item.name !== 'string') throw Error('Transfer tanlovi noto‘g‘ri.');
  return value as TransferOptions;
}

/**
 * Where "Filialga o‘tkazish" is offered: to whoever may transfer, but to an owner only with a
 * second shop, since an owner's goods move only between their own shops.
 */
export function offersTransfers(user: UserProfile | null, mayTransfer: boolean): boolean {
  return mayTransfer && (user?.role !== 'owner' || user.tenants.length > 1);
}

/** "Choy, Guruch va yana 2 xil" — what a transfer carries, in one line. */
export function transferGoods(row: TransferRow): string {
  const names = row.items.map(item => item.source_product_name).filter(Boolean);
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} va yana ${names.length - 2} xil`;
}

/** The shop's day and time (Tashkent): "Bugun 14:05", "Kecha 09:30" or "12.12.2026 18:00". */
export function transferTime(iso: string, now = Date.now()): string {
  const at = new Date(iso);
  if (!iso || Number.isNaN(at.getTime())) return '';
  const day = (value: Date) => value.toLocaleDateString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = at.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
  const label = day(at) === day(new Date(now)) ? 'Bugun' : day(at) === day(new Date(now - 86_400_000)) ? 'Kecha' : day(at);
  return `${label} ${time}`;
}

/** "3", "2,5": a quantity as people write it, without trailing zeros. */
export function quantityLabel(value: string | number): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('ru-RU', { maximumFractionDigits: 3 }) : String(value);
}

/** "12 dona, 2,5 kg": quantities added up per unit. */
export function unitTotals(rows: { quantity: string | number; unit?: string }[]): string {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    let milli = 0n;
    try { milli = quantityMilli(String(row.quantity ?? ''), true); } catch { continue; }
    if (milli > 0n) totals.set(row.unit || 'dona', (totals.get(row.unit || 'dona') || 0n) + milli);
  }
  return [...totals].map(([unit, milli]) => `${quantityLabel(Number(milli) / 1000)} ${unit}`).join(', ');
}

/** "2", "2.5": thousandths written the way the quantity field takes them. */
const milliText = (milli: bigint) => {
  const fraction = (milli % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return (milli / 1000n).toString() + (fraction ? '.' + fraction : '');
};

/** "2" for "2.000": the server's quantity as the quantity field shows it. */
export function plainQuantity(value: string | number): string {
  try { return milliText(quantityMilli(String(value), true)); } catch { return String(value ?? ''); }
}

/** One tap on − or +: a whole step, never below zero, kept to 3 decimals. */
export function stepQuantity(value: string, delta: 1 | -1): string {
  let milli = 0n;
  try { milli = quantityMilli(String(value || '0'), true); } catch { milli = 0n; }
  const next = milli + BigInt(delta) * 1000n;
  return milliText(next < 0n ? 0n : next);
}

/** A line of the send form: the goods, how much is sent, and the stock it may not exceed. */
export type SendLine = { source_variant_id: number | null; quantity: string; name?: string; unit?: string; stock?: string | number | null; barcode?: string | null };

/** Problems the server would refuse, said next to the line before anything is sent. */
export function sendProblems(rows: SendLine[]): Record<string, string> {
  const problems: Record<string, string> = {};
  const seen = new Set<number>();
  rows.forEach((row, index) => {
    const field = `items.${index}.quantity`;
    if (!row.source_variant_id) { problems[`items.${index}.source_variant_id`] = 'Tovarni tanlang.'; return; }
    if (seen.has(row.source_variant_id)) { problems[field] = 'Bu tovar ro‘yxatda bor: miqdorini o‘sha qatorda o‘zgartiring.'; return; }
    seen.add(row.source_variant_id);
    let milli = 0n;
    try { milli = quantityMilli(String(row.quantity ?? ''), false); } catch { problems[field] = 'Miqdorni yozing.'; return; }
    if ((row.unit || 'dona') === 'dona' && milli % 1000n) { problems[field] = 'Dona butun son bo‘ladi.'; return; }
    const stock = Number(row.stock);
    if (row.stock != null && row.stock !== '' && Number.isFinite(stock) && Number(milli) / 1000 > stock) problems[field] = `Omborda faqat ${quantityLabel(stock)} ${row.unit || 'dona'} bor.`;
  });
  return problems;
}

export const NEW_CATEGORY = 'new';

export type ReceivePlanLine = {
  item_id: number; product_name: string; variant_name: string; barcode: string; unit: string; currency: string;
  quantity_sent: string; source_category_name: string; suggested_category_id: number | null;
  match: { variant_id: number; product_name: string; variant_name: string; category_name: string } | null;
};
export type ReceivePlanCategory = { id: number; name: string; currency: string; parent_name: string };
export type ReceivePlan = { id: number; kind: 'internal' | 'return'; status: string; source_tenant_name: string; note: string; items: ReceivePlanLine[]; categories: ReceivePlanCategory[] };

const text = (value: unknown) => typeof value === 'string' ? value : '';
const fields = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** What receiving will do, line by line, as the server planned it (v2.1.12). */
export function parseReceivePlan(raw: unknown): ReceivePlan {
  const value = fields(raw);
  if (!Array.isArray(value.items) || !Array.isArray(value.categories) || (value.kind !== 'internal' && value.kind !== 'return')) throw Error('Qabul rejasi tasdiqlanmadi.');
  return {
    id: positiveId(value.id), kind: value.kind, status: text(value.status), source_tenant_name: text(value.source_tenant_name), note: text(value.note),
    items: value.items.map((entry: unknown) => {
      const line = fields(entry), match = line.match ? fields(line.match) : null;
      return {
        item_id: positiveId(line.item_id), product_name: text(line.product_name), variant_name: text(line.variant_name), barcode: text(line.barcode),
        unit: text(line.unit) || 'dona', currency: text(line.currency) || 'UZS', quantity_sent: requiredDecimal(line.quantity_sent),
        source_category_name: text(line.source_category_name),
        suggested_category_id: line.suggested_category_id == null ? null : positiveId(line.suggested_category_id),
        match: match ? { variant_id: positiveId(match.variant_id), product_name: text(match.product_name), variant_name: text(match.variant_name), category_name: text(match.category_name) } : null,
      };
    }),
    categories: value.categories.map((entry: unknown) => {
      const category = fields(entry);
      return { id: positiveId(category.id), name: text(category.name), currency: text(category.currency), parent_name: text(category.parent_name) };
    }),
  };
}

/** A line of the receive form as the receiver left it; blank choices fall back to the plan. */
export type ReceiveRow = { item_id: number; received_quantity: string; discrepancy_reason?: string; category?: string; new_category_name?: string };

/** Where an unknown line goes unless the receiver says otherwise: the sender's category name, else a new one. */
export function receiveChoice(line: ReceivePlanLine, row?: ReceiveRow): { category: string; newName: string } {
  const category = row?.category ?? (line.suggested_category_id ? String(line.suggested_category_id) : NEW_CATEGORY);
  return { category, newName: row?.new_category_name ?? line.source_category_name };
}

/** The shop's categories in the goods' currency, "Ota › Bola" for a subcategory. */
export function categoryChoices(categories: ReceivePlanCategory[], currency: string): { value: string; label: string }[] {
  return categories.filter(category => !currency || category.currency === currency)
    .map(category => ({ value: String(category.id), label: category.parent_name ? `${category.parent_name} › ${category.name}` : category.name }));
}

const variantLabel = (product: string, variant: string) => product + (variant && variant.toLowerCase() !== 'standart' ? ' · ' + variant : '');
export const planLineName = (line: ReceivePlanLine) => variantLabel(line.product_name, line.variant_name);
export const matchName = (line: ReceivePlanLine) => line.match ? variantLabel(line.match.product_name, line.match.variant_name) : '';

/** Field problems keyed as the form shows them (items.N.field), by the draft row's place. */
export function receiveProblems(plan: ReceivePlan, rows: ReceiveRow[]): Record<string, string> {
  const problems: Record<string, string> = {};
  rows.forEach((row, index) => {
    const line = plan.items.find(item => item.item_id === row.item_id);
    if (!line) { problems[`items.${index}.received_quantity`] = 'Bu qator o‘tkazmada yo‘q. Oynani yopib qayta oching.'; return; }
    let received = 0n;
    try { received = quantityMilli(String(row.received_quantity ?? ''), true); } catch { problems[`items.${index}.received_quantity`] = 'Kelgan miqdorni yozing.'; return; }
    const sent = quantityMilli(line.quantity_sent, true);
    if (received > sent) { problems[`items.${index}.received_quantity`] = `Jo‘natilganidan (${quantityLabel(line.quantity_sent)}) ko‘p bo‘lmaydi.`; return; }
    if (line.unit === 'dona' && received % 1000n) { problems[`items.${index}.received_quantity`] = 'Dona butun son bo‘ladi.'; return; }
    if (received !== sent && !String(row.discrepancy_reason || '').trim()) problems[`items.${index}.discrepancy_reason`] = 'Kam kelgan bo‘lsa, sababini yozing.';
    if (received > 0n && !line.match && plan.kind === 'internal') {
      const choice = receiveChoice(line, row);
      if (choice.category === NEW_CATEGORY) { if (!choice.newName.trim()) problems[`items.${index}.new_category_name`] = 'Yangi kategoriya nomini yozing.'; }
      else if (!choice.category) problems[`items.${index}.destination_category_id`] = 'Kategoriyani tanlang.';
    }
  });
  return problems;
}

/** The receive lines as the server takes them: a category only for goods this shop does not have yet. */
export function receiveItems(plan: ReceivePlan, rows: ReceiveRow[]) {
  return rows.map(row => {
    const line = plan.items.find(item => item.item_id === row.item_id);
    const received = String(row.received_quantity ?? '').trim();
    const reason = String(row.discrepancy_reason || '').trim();
    const result: { item_id: number; received_quantity: string; destination_variant_id: null; destination_category_id: number | null; discrepancy_reason: string; new_category_name?: string } = {
      item_id: row.item_id, received_quantity: received, destination_variant_id: null, destination_category_id: null, discrepancy_reason: reason,
    };
    let milli = 0n;
    try { milli = quantityMilli(received, true); } catch { return result; }
    if (line && milli === quantityMilli(line.quantity_sent, true)) result.discrepancy_reason = '';
    if (line && milli > 0n && !line.match && plan.kind === 'internal') {
      const choice = receiveChoice(line, row);
      if (choice.category === NEW_CATEGORY) result.new_category_name = choice.newName.trim().replace(/\s+/g, ' ');
      else result.destination_category_id = Number(choice.category);
    }
    return result;
  });
}

/** What pressing "Qabul qilish" will do, in one line under the button. */
export function receiveSummary(plan: ReceivePlan, rows: ReceiveRow[]): string {
  const arriving = rows.flatMap(row => {
    const line = plan.items.find(item => item.item_id === row.item_id);
    let milli = 0n;
    try { milli = quantityMilli(String(row.received_quantity ?? ''), true); } catch { return []; }
    return line && milli > 0n ? [{ line, row }] : [];
  });
  if (!arriving.length) return 'Hech narsa omborga qo‘shilmaydi.';
  const fresh = arriving.filter(({ line }) => !line.match && plan.kind === 'internal');
  const names = new Set(fresh.map(({ line, row }) => receiveChoice(line, row)).filter(choice => choice.category === NEW_CATEGORY)
    .map(choice => choice.newName.trim().toLocaleLowerCase('uz')).filter(Boolean));
  const parts = [`Omborga qo‘shiladi: ${unitTotals(arriving.map(({ line, row }) => ({ quantity: row.received_quantity, unit: line.unit })))}`];
  if (fresh.length) parts.push(`${fresh.length} ta yangi tovar kartasi`);
  if (names.size) parts.push(`${names.size} ta yangi kategoriya`);
  return parts.join(' · ');
}
