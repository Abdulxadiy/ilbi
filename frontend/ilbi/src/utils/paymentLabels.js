/** The words people see for the payment codes the server stores (cash, card, debt). */
const PAYMENT_LABELS = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya' };

export function paymentTypeLabel(value) {
  const code = String(value || 'cash').toLowerCase();
  return PAYMENT_LABELS[code] || String(value);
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
