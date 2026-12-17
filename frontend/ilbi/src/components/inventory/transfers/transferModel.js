// «Filialga o‘tkazish»: the rules behind the send and receive screens, apart from React so
// tests/branchTransfers.test.js can read them. Only the goods travel (2026-12-17): the sender
// picks goods and quantities, the receiving shop decides where new goods go in its catalog.
import { formatNumber } from '../../../utils/displayFormat.js';

/** The receiver names a new category instead of choosing one of its own. */
export const NEW_CATEGORY = '__new__';

const STATUS = {
  pending: { label: 'Yo‘lda', tone: 'amber' },
  delivered: { label: 'Qabul qilindi', tone: 'green' },
  // Older transfers the owner moved in one step, before every transfer was received.
  delivered_owner: { label: 'Qabul qilindi', tone: 'green' },
  discrepancy: { label: 'Tafovut bor', tone: 'rose' },
  closed: { label: 'Tafovut yopildi', tone: 'muted' },
};

export const statusOf = transfer => STATUS[transfer?.status] || { label: transfer?.status || '—', tone: 'muted' };

/** "2,5" and "2.5" both read as 2.5; anything else is NaN. */
export function parseQuantity(value) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(text)) return NaN;
  return Number(text);
}

/** "2.000" → "2", "1.250" → "1,25". */
export const quantityText = value => formatNumber(value, 3);

const rounded = value => Math.round(value * 1000) / 1000;

/** The quantity one step up or down, never below zero (the stepper's −/+). */
export function stepQuantity(value, delta) {
  const current = parseQuantity(value);
  return String(Math.max(0, rounded((Number.isFinite(current) ? current : 0) + delta)));
}

/** "12 dona · 2,5 kg": amounts per unit, in the order the units first appear. */
export function unitTotals(rows, quantityOf, unitOf) {
  const totals = new Map();
  for (const row of rows) {
    const quantity = parseQuantity(quantityOf(row));
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    const unit = unitOf(row) || 'dona';
    totals.set(unit, rounded((totals.get(unit) || 0) + quantity));
  }
  return [...totals].map(([unit, quantity]) => `${quantityText(quantity)} ${unit}`).join(' · ');
}

/** What is wrong with a quantity typed for sending, or ''. */
export function quantityProblem(value, { unit, available } = {}) {
  const quantity = parseQuantity(value);
  if (!Number.isFinite(quantity) || quantity <= 0) return 'Miqdorni yozing';
  if (unit === 'dona' && !Number.isInteger(quantity)) return 'Dona butun son bo‘ladi';
  const left = Number(available);
  if (available !== undefined && available !== null && available !== '' && Number.isFinite(left) && quantity > left) {
    return `Omborda ${quantityText(left)} ${unit || ''} bor`.trim();
  }
  return '';
}

/** Only what the screen needs of a catalog variant, so a saved draft stays small. */
export function draftVariant(variant) {
  return {
    id: variant.id,
    product_name: variant.product_name || '',
    name: variant.name || '',
    barcode: variant.barcode || '',
    unit: variant.unit || 'dona',
    currency: variant.currency || 'UZS',
    category_name: variant.category_name || '',
    stock_quantity: variant.stock_quantity ?? null,
    image: variant.image || '',
  };
}

/** Adding goods already on the list adds one more instead of a second line. */
export function addToDraft(rows, variant) {
  const index = rows.findIndex(row => row.variant.id === variant.id);
  if (index < 0) return [...rows, { variant: draftVariant(variant), quantity: '1' }];
  return rows.map((row, i) => (i === index ? { ...row, quantity: stepQuantity(row.quantity, 1) } : row));
}

export const variantTitle = variant => {
  const name = String(variant?.name || '').trim();
  const product = String(variant?.product_name || '').trim();
  return name && !/^standart$/i.test(name) ? `${product} / ${name}` : product || name;
};

export function draftProblems(rows) {
  const problems = {};
  for (const row of rows) {
    const problem = quantityProblem(row.quantity, { unit: row.variant.unit, available: row.variant.stock_quantity });
    if (problem) problems[row.variant.id] = problem;
  }
  return problems;
}

export function dispatchBody({ requestKey, destinationId, rows, note }) {
  return {
    request_key: requestKey,
    destination_tenant_id: Number(destinationId),
    items: rows.map(row => ({ source_variant_id: row.variant.id, quantity: String(parseQuantity(row.quantity)) })),
    note: String(note || '').trim(),
  };
}

/** The receive form as it opens: everything arrived; new goods go to the suggested category
 * (the sender's category name, when the shop has one) or to a new one of that name. */
export function receiveRows(plan) {
  return Object.fromEntries((plan?.items || []).map(line => [line.item_id, {
    received: quantityText(line.quantity_sent).replace(/\s/g, ''),
    reason: '',
    category: line.match ? '' : line.suggested_category_id ? String(line.suggested_category_id) : NEW_CATEGORY,
    newName: line.source_category_name || '',
  }]));
}

export function receiveProblems(plan, rows) {
  const problems = {};
  for (const line of plan?.items || []) {
    const row = rows[line.item_id];
    if (!row) continue;
    const received = parseQuantity(row.received);
    const sent = Number(line.quantity_sent);
    let problem = '';
    if (!Number.isFinite(received) || received < 0) problem = 'Kelgan miqdorni yozing';
    else if (received > sent) problem = `Yuborilganidan (${quantityText(sent)}) ko‘p bo‘lmaydi`;
    else if (line.unit === 'dona' && !Number.isInteger(received)) problem = 'Dona butun son bo‘ladi';
    else if (received !== sent && !row.reason.trim()) problem = 'Farq sababini yozing';
    else if (received > 0 && !line.match) {
      if (row.category === NEW_CATEGORY) {
        if (!row.newName.trim()) problem = 'Yangi kategoriya nomini yozing';
      } else if (!row.category) problem = 'Kategoriyani tanlang';
    }
    if (problem) problems[line.item_id] = problem;
  }
  return problems;
}

export function receiveBody(plan, rows) {
  return {
    items: (plan?.items || []).map(line => {
      const row = rows[line.item_id];
      const received = parseQuantity(row.received);
      const body = {
        item_id: line.item_id,
        received_quantity: String(received),
        discrepancy_reason: received === Number(line.quantity_sent) ? '' : row.reason.trim(),
      };
      if (received > 0 && !line.match) {
        if (row.category === NEW_CATEGORY) body.new_category_name = row.newName.trim();
        else body.destination_category_id = Number(row.category);
      }
      return body;
    }),
  };
}

/** What receiving will do, in words for the button row. */
export function receiveSummary(plan, rows) {
  const lines = plan?.items || [];
  const arriving = lines.filter(line => parseQuantity(rows[line.item_id]?.received) > 0);
  const newCards = arriving.filter(line => !line.match).length;
  const names = new Set(arriving
    .filter(line => !line.match && rows[line.item_id].category === NEW_CATEGORY)
    .map(line => rows[line.item_id].newName.trim().toLocaleLowerCase('uz'))
    .filter(Boolean));
  return {
    amount: unitTotals(arriving, line => rows[line.item_id].received, line => line.unit),
    newCards,
    newCategories: names.size,
  };
}

/** The shop's categories in the goods' currency, "Ota › Bola" for a subcategory. */
export function categoryChoices(categories, currency) {
  return (categories || [])
    .filter(category => !currency || category.currency === currency)
    .map(category => ({
      value: String(category.id),
      label: category.parent_name ? `${category.parent_name} › ${category.name}` : category.name,
    }));
}

/** Lines of a received transfer that may still go back, with how much. */
export function returnableLines(transfer) {
  return (transfer?.items || [])
    .map(item => ({
      item,
      available: rounded(Number(item.quantity_received || 0) - Number(item.quantity_returned || 0)
        - Number(item.quantity_return_in_transit || 0)),
    }))
    .filter(row => row.available > 0);
}

const RECEIVED = new Set(['delivered', 'delivered_owner', 'discrepancy', 'closed']);

/** What the shop on screen may do with a transfer. Returns go back from the shop that
 * received the goods; only the sending shop's owner closes a discrepancy. */
export function transferActions(transfer, { tenantId, isOwner }) {
  const incoming = String(transfer?.destination_tenant) === String(tenantId);
  return {
    incoming,
    receive: incoming && transfer.status === 'pending',
    giveBack: incoming && transfer.kind === 'internal' && RECEIVED.has(transfer.status) && returnableLines(transfer).length > 0,
    closeDiscrepancy: !incoming && Boolean(isOwner) && transfer.status === 'discrepancy',
  };
}

export function transferAmount(transfer) {
  const items = transfer?.items || [];
  const amount = unitTotals(items, item => item.quantity_sent, item => item.unit);
  return [`${items.length} xil tovar`, amount].filter(Boolean).join(' · ');
}
