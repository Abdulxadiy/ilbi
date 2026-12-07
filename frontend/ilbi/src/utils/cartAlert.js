// Carts emptied at the till without a sale (F-16). The till remembers what the cart has held
// since it was last empty. When it is cleared, or emptied line by line, that goes to the server,
// which records it once by its key and reports it on Telegram if the shop asked for that.
import { readAccountDraft, writeAccountDraft } from './accountDrafts.js';

export const CART_ALERT_LINES = 100; // lines the server takes in one report
export const CART_ALERT_QUEUE = 20; // reports kept while the server cannot be reached
const WATCH = 'pos_cart_watch';
const QUEUE = 'pos_cart_alerts';

const rounded = (value, places) => {
  const scale = 10 ** places;
  return Math.round((Number(value) || 0) * scale) / scale;
};

/**
 * Adds the cart's lines to what it has held: each item at the most it reached, with its latest
 * price. `priceOf(item)` is the till's own price for the line.
 */
export function watchCart(watch, cart, priceOf) {
  const lines = Array.isArray(watch) ? watch.filter((line) => Number.isInteger(line?.id)).map((line) => ({ ...line })) : [];
  for (const item of cart || []) {
    const id = Number(item?.variant?.id);
    if (!Number.isInteger(id) || id < 1) continue;
    const quantity = Number(item.quantity) || 0;
    const price = Number(priceOf(item)) || 0;
    const seen = lines.find((line) => line.id === id);
    if (seen) {
      seen.quantity = Math.max(Number(seen.quantity) || 0, quantity);
      seen.price = price;
    } else {
      lines.push({ id, quantity, price });
    }
  }
  return lines;
}

/** The report's lines as the server takes them: what was watched plus the cart now. */
export function cartAlertItems(watch, cart, priceOf) {
  return watchCart(watch, cart, priceOf)
    .map((line) => ({
      product_variant_id: line.id,
      quantity: rounded(line.quantity, 3),
      unit_price: Math.max(rounded(line.price, 2), 0),
    }))
    .filter((line) => line.quantity > 0)
    .slice(0, CART_ALERT_LINES);
}

export function readCartWatch(userId, tenantId) {
  const watch = readAccountDraft(WATCH, userId, tenantId, []);
  return Array.isArray(watch) ? watch : [];
}

export const writeCartWatch = (userId, tenantId, watch) => writeAccountDraft(WATCH, userId, tenantId, watch);

const queued = (row) => typeof row?.client_key === 'string' && Array.isArray(row.items) && row.items.length > 0;

export function readCartAlerts(userId, tenantId) {
  const queue = readAccountDraft(QUEUE, userId, tenantId, []);
  return Array.isArray(queue) ? queue.filter(queued) : [];
}

/** Keeps a report until the server has it; the newest CART_ALERT_QUEUE are kept. */
export function queueCartAlert(userId, tenantId, alert) {
  const queue = readCartAlerts(userId, tenantId).filter((row) => row.client_key !== alert.client_key);
  queue.push(alert);
  return writeAccountDraft(QUEUE, userId, tenantId, queue.slice(-CART_ALERT_QUEUE));
}

/** No connection, a timeout, an expired sign-in, the desktop's unsent sales, throttling or the server: try later. */
export function retryLater(error) {
  const status = Number(error?.status) || 0;
  return status === 0 || [401, 408, 409, 425, 429].includes(status) || status >= 500;
}

const sending = new Set();

/**
 * Sends the queued reports, oldest first. A report the server refuses for good is dropped; the
 * first failure worth trying later stops the round. The server takes each key once.
 */
export async function sendCartAlerts(userId, tenantId, send) {
  const scope = `${userId}:${tenantId}`;
  if (!userId || !tenantId || sending.has(scope)) return 0;
  sending.add(scope);
  const tried = new Set();
  let sent = 0;
  try {
    for (;;) {
      const alert = readCartAlerts(userId, tenantId).find((row) => !tried.has(row.client_key));
      if (!alert) break;
      tried.add(alert.client_key);
      try {
        await send({ client_key: alert.client_key, reason: alert.reason, items: alert.items });
        sent += 1;
      } catch (error) {
        if (retryLater(error)) break;
      }
      const rest = readCartAlerts(userId, tenantId).filter((row) => row.client_key !== alert.client_key);
      writeAccountDraft(QUEUE, userId, tenantId, rest);
    }
  } finally {
    sending.delete(scope);
  }
  return sent;
}

// The shop's choice of where a report goes (F-16 settings).
export const CART_ALERT_TARGETS = [
  { value: 'none', title: 'Yuborilmasin', desc: 'Faqat audit jurnaliga yoziladi' },
  { value: 'both', title: 'Ikkalasiga ham', desc: 'Guruh yoki kanalga va do‘kon egasining shaxsiy Telegramiga' },
  { value: 'group', title: 'Faqat Guruh / Kanalga', desc: 'Do‘kon Telegram guruhi yoki kanaliga' },
  { value: 'personal', title: 'Faqat Shaxsiy Chatga', desc: 'Faqat do‘kon egasining shaxsiy Telegramiga' },
];

/** Why a chosen target would not reach anyone yet; empty when it would. */
export function cartAlertHints(target, settings) {
  const hints = [];
  if (['group', 'both'].includes(target) && !settings?.telegram_group_set) {
    hints.push('Guruh yoki kanal IDsi saqlanmagan: guruhga xabar bormaydi. Uni yuqoridagi maydonga kiritib saqlang.');
  }
  if (['personal', 'both'].includes(target) && !settings?.owner_telegram_linked) {
    hints.push('Do‘kon egasi @ilbi_bot bilan bog‘lanmagan: shaxsiy chatga xabar bormaydi. Botga kirib telefon raqamingizni yuboring.');
  }
  return hints;
}
