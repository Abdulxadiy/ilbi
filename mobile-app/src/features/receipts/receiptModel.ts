/** Saved receipt fields only: never fetch current store configuration for an old sale. */
import { lineDeductions, receiptDeductions } from '../cart/promotions';
import { saleBonusView } from '../cart/bonus';
const text = (value: unknown) => typeof value === 'string' ? value : '';
export const escapeReceiptHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
export function receiptMoney(value: unknown) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+(?:\.\d{1,2})?$/.test(String(value)) || !Number.isFinite(Number(value))) return '—';
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (Number(fraction) ? ',' + fraction.padEnd(2, '0') : '');
}
// A line a promotion or a discount touched shows quantity × price, with what came off below it;
// the sale's promotions (F-11) and discounts (F-03) are listed at the total, as the web receipt
// shows them.
const sum = (value: number) => receiptMoney(value.toFixed(2));
function receiptDiscount(sale: { total_amount?: unknown; promotion?: unknown; discount?: unknown }) {
  const view = receiptDeductions(sale);
  if (!view) return null;
  const discount = view.discount;
  return {
    label: view.label, totalBefore: sum(view.before),
    promotion: view.promotion ? sum(view.promotion.amount) : '',
    promotionItems: view.promotion ? view.promotion.items.map(item => ({ label: item.label, off: sum(item.off) })) : [],
    lines: discount && discount.lines > 0 ? sum(discount.lines) : '',
    receipt: discount && discount.receipt > 0 ? sum(discount.receipt) : '',
    receiptLabel: discount ? discount.receiptLabel : '',
  };
}
export function receiptView(sale: any) {
  const saved = sale.receipt_snapshot, hasSnapshot = Boolean(saved && typeof saved === 'object' && !Array.isArray(saved) && Object.keys(saved).length);
  const snapshot = hasSnapshot ? saved : {};
  const parties = snapshot.document_parties;
  const hasParties = Boolean(parties && typeof parties === 'object' && !Array.isArray(parties) && parties.version === 1);
  const storeName = hasSnapshot ? text(snapshot.store_name) : text(sale.tenant_name) || (sale._preview ? 'Demo do‘kon' : '—');
  const paperWidth = snapshot.receipt_paper_width === '80mm' ? '80mm' : '58mm';
  const sourceItems: any[] = Array.isArray(sale.items) ? sale.items : [];
  // F-10: what the receipt earned the customer and what their card holds now, from the
  // receipt's own saved figures, so an old receipt prints the same way for ever.
  const savedBonus = saleBonusView(sale);
  return {
    discount: receiptDiscount(sale),
    bonus: savedBonus ? {
      spent: savedBonus.spent > 0 ? sum(savedBonus.spent) : '',
      earned: savedBonus.earned > 0 ? sum(savedBonus.earned) : '',
      earnedLabel: savedBonus.earnedLabel,
      balanceAfter: sum(savedBonus.balanceAfter),
    } : null,
    storeName, hasSnapshot, hasParties, paperWidth, pdfWidth: Math.ceil((paperWidth === '80mm' ? 80 : 58) * 72 / 25.4),
    cashierName: text(hasParties ? parties.cashier_name : sale.sold_by_name),
    customerName: text(hasParties ? parties.customer_name : sale.counterparty_name),
    recipientName: text(hasParties ? parties.recipient_store_name : sale.b2b_target_tenant_name),
    address: text(snapshot.store_address), phone: text(snapshot.receipt_phone), header: text(snapshot.receipt_header), footer: text(snapshot.receipt_footer),
    sellerName: text(snapshot.seller_name), sellerTaxIdentifier: text(snapshot.seller_tax_identifier), storeCode: text(snapshot.store_code),
    showCashier: hasSnapshot ? snapshot.receipt_show_cashier === true : true,
    showCustomer: hasSnapshot ? snapshot.receipt_show_customer === true : true,
    showItemTax: hasSnapshot ? snapshot.receipt_show_item_tax === true : false,
    items: sourceItems.map((item: any) => ({
      ...lineDiscount(item),
      productName: text(item.product_name), quantity: /^\d+(?:\.\d{1,3})?$/.test(String(item.quantity)) ? String(item.quantity) : '—',
      unitPrice: receiptMoney(item.unit_price), lineTotal: lineDeductions(item) ? sum(lineDeductions(item)!.gross) : receiptMoney(item.total_price),
      taxAmount: receiptMoney(item.tax_amount), taxRate: receiptMoney(item.tax_rate), unit: text(item.unit),
      variantName: text(item.product_variant_name), code: text(item.product_code), sku: text(item.product_sku),
      barcode: text(item.product_barcode), mxik: text(item.mxik), packageCode: text(item.package_code),
      returnedQuantity: /^\d+(?:\.\d{1,3})?$/.test(String(item.voided_quantity)) ? String(item.voided_quantity) : '—',
      hasProductSnapshot: item.receipt_product_snapshot_version === 1,
    })),
  };
}
export type ReceiptView = ReturnType<typeof receiptView>;
function lineDiscount(item: { total_price?: unknown; promotion?: unknown; discount?: unknown }) {
  const view = lineDeductions(item);
  return {
    promotionLabel: view?.promotion ? view.promotion.text : '', promotionLine: view?.promotion ? sum(view.promotion.amount) : '',
    discountLabel: view?.discount ? view.discount.label : '', discountLine: view?.discount ? sum(view.discount.amount) : '',
  };
}
