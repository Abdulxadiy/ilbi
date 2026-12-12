/** The words people see for the payment codes the server stores (cash, card, debt, mixed). */
const PAYMENT_LABELS = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya', bonus: 'Bonus', mixed: 'Aralash' };
/** The money a shop counts; these are also the values payment_type takes beside "mixed". */
export const PAYMENT_KINDS = ['cash', 'card', 'debt'];
/** The parts a receipt may be split between: bonus points (F-10) are paid with, not money. */
export const PAYMENT_PART_KINDS = [...PAYMENT_KINDS, 'bonus'];

export function paymentTypeLabel(value) {
  const code = String(value || 'cash').toLowerCase();
  return PAYMENT_LABELS[code] || String(value);
}

function amountOf(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * How a receipt was paid, as `[{ kind, label, amount }]` (F-04). A mixed receipt has a
 * part per kind; any other one is all of its total in its own kind.
 */
export function paymentParts(sale) {
  const parts = sale?.payment_parts;
  if (parts && typeof parts === 'object' && Object.keys(parts).length) {
    return PAYMENT_PART_KINDS.filter((kind) => amountOf(parts[kind]) > 0)
      .map((kind) => ({ kind, label: PAYMENT_LABELS[kind], amount: amountOf(parts[kind]) }));
  }
  const kind = String(sale?.payment_type || sale?.payment_method || 'cash').toLowerCase();
  return [{ kind, label: paymentTypeLabel(kind), amount: amountOf(sale?.total_amount) }];
}

/** What the customer took on credit in this receipt (0 when nothing). */
export function debtPart(sale) {
  return paymentParts(sale).find((part) => part.kind === 'debt')?.amount || 0;
}

export function saleHasDebt(sale) {
  return debtPart(sale) > 0;
}

const SELLER_PROFILE_STATUS = {
  pending: 'Tekshiruv kutilmoqda',
  approved: 'Tasdiqlangan',
  rejected: 'Rad etilgan',
  expired: 'Muddati o‘tgan',
};

/** A seller profile's state in words; the server's own wording wins when it is sent. */
export function sellerProfileStatusLabel(profile) {
  return profile?.status_display || SELLER_PROFILE_STATUS[profile?.status] || '';
}

const OPENING_DEBT_NOTE = /boshlang[‘’'`ʻ]?ich nasiya/i;

/**
 * The words for one debt payment in the customer lists. A payment lowers the debt and is shown
 * as "+amount". A correction carries a sign (below zero adds to the debt), which read as a
 * strange "Tuzatish: -3 416 000"; it now says what happened, and the debt a customer brought
 * from a file or the old program is called their opening debt.
 */
export function debtPaymentText(payment, format = value => String(value)) {
  const amount = Number(payment?.amount) || 0;
  const money = `${format(Math.abs(amount))} ${payment?.currency || ''}`.trim();
  if (!payment?.is_correction) return `+${format(amount)} ${payment?.currency || ''}`.trim();
  if (OPENING_DEBT_NOTE.test(String(payment.note || ''))) {
    return amount <= 0 ? `Boshlang‘ich qarz: ${money}` : `Boshlang‘ich haq: ${money}`;
  }
  return amount < 0 ? `Qarz qo‘shildi: ${money}` : `Qarz kamaytirildi: ${money}`;
}
