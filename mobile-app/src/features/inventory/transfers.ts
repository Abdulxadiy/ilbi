import type { UserProfile, UserTenant } from '../auth/AuthContext';
import { positiveId, requiredDecimal } from '../reports/model';

/** Goods moved between the owner's shops (filiallar), as the server reports them. */
export const transferStatusLabels: Record<string, string> = {
  pending: 'Yo‘lda', delivered: 'Qabul qilindi', delivered_owner: 'O‘tkazildi', discrepancy: 'Tafovut bor', closed: 'Tafovut yopilgan',
};

export type TransferItem = {
  id: number; source_product_name: string; source_variant_name: string;
  quantity_sent: string; quantity_received: string; quantity_returned: string; quantity_return_in_transit: string;
  discrepancy_reason?: string; destination_variant?: number | null; destination_category?: number | null;
};
export type TransferRow = {
  id: number; kind: 'internal' | 'return'; status: string; source_tenant: number; destination_tenant: number;
  source_tenant_name: string; destination_tenant_name: string; sent_at: string; note?: string; items: TransferItem[];
};

export function transferRow(value: any): TransferRow {
  if (!value || !Array.isArray(value.items) || !Object.hasOwn(transferStatusLabels, value.status) || !['internal', 'return'].includes(value.kind)) throw Error('Transfer yozuvi tasdiqlanmadi.');
  const row = { ...value, id: positiveId(value.id), source_tenant: positiveId(value.source_tenant), destination_tenant: positiveId(value.destination_tenant) };
  row.items = value.items.map((item: any) => ({ ...item, id: positiveId(item.id), quantity_sent: requiredDecimal(item.quantity_sent), quantity_received: requiredDecimal(item.quantity_received), quantity_returned: requiredDecimal(item.quantity_returned), quantity_return_in_transit: requiredDecimal(item.quantity_return_in_transit) }));
  return row;
}

type Choice = { id: number; name: string };
export type TransferOptions = { categories: Choice[]; targets: (Choice & { categories: Choice[] })[] };
export function parseTransferOptions(value: any): TransferOptions {
  if (!value || !Array.isArray(value.categories) || !Array.isArray(value.targets)) throw Error('Transfer tanlovlari tasdiqlanmadi.');
  for (const item of [...value.categories, ...value.targets]) if (!Number.isSafeInteger(item.id) || item.id < 1 || typeof item.name !== 'string') throw Error('Transfer tanlovi noto‘g‘ri.');
  return value as TransferOptions;
}

/**
 * The owner of both shops sends: the server moves the goods at once, with no receiving
 * step (its "owner flow"). Anyone else's goods wait until the other shop receives them.
 */
export function arrivesAtOnce(user: UserProfile | null, source: UserTenant | null, destinationId: number | null | undefined): boolean {
  if (!user || user.role !== 'owner' || !source || !destinationId) return false;
  const owns = (id: number) => user.tenants.some(tenant => tenant.id === id && tenant.is_owner);
  return owns(source.id) && owns(destinationId);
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
