// Carts emptied without a sale (F-16), as at the web till. The phone remembers what the cart has
// held since it was last empty; when the cashier clears it, or takes the last line off, that goes
// to the server, which records it once by its key and reports it on Telegram if the shop asked.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { request } from '../../api/client';
import { scopedKey } from '../../api/environment';
import { failureDetails } from '../../api/errors';

export type WatchLine = { id: number; quantity: number; price: number };
export type CartAlertItem = { product_variant_id: number; quantity: number; unit_price: number };
export type CartAlertReason = 'cleared' | 'emptied';
export type CartAlert = { client_key: string; reason: CartAlertReason; items: CartAlertItem[] };
type Line = { variantId: number; quantity: number; unitPrice: number };

export const CART_ALERT_LINES = 100; // lines the server takes in one report
export const CART_ALERT_QUEUE = 20; // reports kept while the server cannot be reached

const rounded = (value: number, places: number) => { const scale = 10 ** places; return Math.round((Number(value) || 0) * scale) / scale; };

/** What was saved with the cart draft; anything malformed is dropped rather than trusted. */
export function parseWatch(input: unknown): WatchLine[] {
  if (!Array.isArray(input)) return [];
  return input.filter((line): line is WatchLine => Boolean(line) && Number.isInteger(line.id) && line.id > 0
    && Number.isFinite(line.quantity) && Number.isFinite(line.price)).map(line => ({ id: line.id, quantity: line.quantity, price: line.price }));
}

/** Adds the cart's lines to what it has held: each item at the most it reached, with its latest price. */
export function watchCart(watch: readonly WatchLine[] | undefined, items: readonly Line[]): WatchLine[] {
  const lines = parseWatch(watch);
  for (const item of items) {
    if (!Number.isInteger(item.variantId) || item.variantId < 1) continue;
    const quantity = Number(item.quantity) || 0, price = Number(item.unitPrice) || 0;
    const seen = lines.find(line => line.id === item.variantId);
    if (seen) { seen.quantity = Math.max(seen.quantity, quantity); seen.price = price; }
    else lines.push({ id: item.variantId, quantity, price });
  }
  return lines;
}

/** The report's lines as the server takes them: what was watched plus the cart now. */
export function cartAlertItems(watch: readonly WatchLine[] | undefined, items: readonly Line[]): CartAlertItem[] {
  return watchCart(watch, items)
    .map(line => ({ product_variant_id: line.id, quantity: rounded(line.quantity, 3), unit_price: Math.max(rounded(line.price, 2), 0) }))
    .filter(line => line.quantity > 0)
    .slice(0, CART_ALERT_LINES);
}

/** No connection, a timeout, an expired sign-in, throttling or the server: try again later. */
export function retryLater(error: unknown): boolean {
  const status = failureDetails(error).status;
  return status === 0 || [401, 408, 409, 425, 429].includes(status) || status >= 500;
}

const queueKey = (userId: number, tenantId: number) => scopedKey('cart-alerts', userId, tenantId);
let queueWrites: Promise<unknown> = Promise.resolve();
// One change to the stored queue at a time, so a report queued while others are sent is kept.
function changeQueue<T>(userId: number, tenantId: number, change: (queue: CartAlert[]) => { queue: CartAlert[]; result: T }): Promise<T> {
  const run = queueWrites.catch(() => {}).then(async () => {
    const { queue, result } = change(await readCartAlerts(userId, tenantId));
    await AsyncStorage.setItem(queueKey(userId, tenantId), JSON.stringify(queue));
    return result;
  });
  queueWrites = run;
  return run;
}

export async function readCartAlerts(userId: number, tenantId: number): Promise<CartAlert[]> {
  let stored: unknown;
  try { stored = JSON.parse(await AsyncStorage.getItem(queueKey(userId, tenantId)) || '[]'); } catch { stored = []; }
  if (!Array.isArray(stored)) return [];
  return stored.filter((row): row is CartAlert => Boolean(row) && typeof row.client_key === 'string'
    && (row.reason === 'cleared' || row.reason === 'emptied') && Array.isArray(row.items) && row.items.length > 0);
}

/** Keeps a report until the server has it; the newest CART_ALERT_QUEUE are kept. */
export function queueCartAlert(userId: number, tenantId: number, alert: CartAlert): Promise<void> {
  return changeQueue(userId, tenantId, queue => ({
    queue: [...queue.filter(row => row.client_key !== alert.client_key), alert].slice(-CART_ALERT_QUEUE), result: undefined,
  }));
}

export const postCartAlert = (alert: CartAlert) => request('/sales/cart-alerts/', { method: 'POST', body: alert });

const sending = new Set<string>();
/**
 * Sends the queued reports, oldest first. A report the server refuses for good is dropped; the
 * first failure worth trying later stops the round. The server takes each key once.
 */
export async function sendCartAlerts(userId: number | undefined, tenantId: number | undefined, send: (alert: CartAlert) => Promise<unknown> = postCartAlert): Promise<number> {
  if (!userId || !tenantId) return 0;
  const scope = userId + ':' + tenantId;
  if (sending.has(scope)) return 0;
  sending.add(scope);
  const tried = new Set<string>();
  let sent = 0;
  try {
    for (;;) {
      const alert = (await readCartAlerts(userId, tenantId)).find(row => !tried.has(row.client_key));
      if (!alert) break;
      tried.add(alert.client_key);
      try { await send({ client_key: alert.client_key, reason: alert.reason, items: alert.items }); sent += 1; }
      catch (error) { if (retryLater(error)) break; }
      await changeQueue(userId, tenantId, queue => ({ queue: queue.filter(row => row.client_key !== alert.client_key), result: undefined }));
    }
  } finally { sending.delete(scope); }
  return sent;
}
