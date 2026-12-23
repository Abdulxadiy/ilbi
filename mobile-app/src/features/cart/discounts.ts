// Till discounts (F-03), counted exactly as the server counts them (backend apps/sales/discounts.py)
// and as the web till does (frontend utils/discounts.js): whole tiyin with BigInt, so the phone shows
// the total the receipt will carry.
//
// A line discount comes off quantity × price, less what promotions took off it (F-11, see
// promotions.ts), as a percent of it or an amount for the whole line. A receipt discount comes off
// what is left and is shared among the lines in proportion, tiyin by tiyin: the largest remainders
// get the extra tiyin, ties go to the line with the smaller variant id. A line a promotion made
// free takes no share. VAT is worked out after the discount.
import type { TaxSettings } from '../../domain/tax';
import type { CartCurrency } from './currency';

export type DiscountKind = 'percent' | 'amount';
export interface DiscountRequest { kind: DiscountKind; value: string; }
export const DISCOUNT_KINDS: { value: DiscountKind; label: string }[] = [
  { value: 'percent', label: 'Foiz (%)' },
  { value: 'amount', label: 'Summa' },
];

const roundDivide = (value: bigint, divisor: bigint) => (value + divisor / 2n) / divisor;

/** "12.5" → 1250n at two places; a further digit rounds half up, as Decimal.quantize does. */
export function scaled(value: unknown, places: number): bigint | null {
  const text = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d*(\.\d*)?$/.test(text) || text === '' || text === '.') return null;
  const [whole = '0', fraction = ''] = text.split('.');
  const digits = fraction.padEnd(places + 1, '0');
  return BigInt((whole || '0') + digits.slice(0, places)) + (Number(digits[places]) >= 5 ? 1n : 0n);
}
const som = (minor: bigint) => Number(minor) / 100;
function formatSum(minor: bigint) {
  const whole = (minor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const fraction = minor % 100n;
  return whole + (fraction ? '.' + fraction.toString().padStart(2, '0') : '');
}
/** The receipt's money in the server's words: "12 500 so‘m" or "$1,250.00". */
function inCurrency(minor: bigint, currency: CartCurrency) {
  if (currency !== 'USD') return formatSum(minor) + ' so‘m';
  return '$' + (minor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (minor % 100n).toString().padStart(2, '0');
}
export function formatPercent(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 100) / 100) : '';
}

function taxed(amount: bigint, tax: Partial<TaxSettings>) {
  if (!tax?.is_vat_payer) return { net: amount, tax: 0n, total: amount };
  const rate = scaled(tax.vat_rate ?? '0', 2) ?? 0n;
  if (tax.price_includes_vat !== false) {
    const net = roundDivide(amount * 10000n, 10000n + rate);
    return { net, tax: amount - net, total: amount };
  }
  const vat = roundDivide(amount * rate, 10000n);
  return { net: amount, tax: vat, total: amount + vat };
}

export type ProblemKey = number | 'receipt';
// A discount that cannot be given: an Error that names the line (or the receipt) it is about.
type DiscountProblem = Error & { discountKey: ProblemKey };
const problem = (message: string, key: ProblemKey): DiscountProblem => Object.assign(new Error(message), { discountKey: key });
type Fraction = [bigint, bigint];
export const isGiven = (discount: DiscountRequest | null | undefined): discount is DiscountRequest =>
  Boolean(discount && discount.value !== '' && discount.value !== null && discount.value !== undefined);

/** What a request takes off `base` tiyin; throws DiscountProblem in the server's words. */
function cut(request: DiscountRequest, base: bigint, what: string, key: ProblemKey, currency: CartCurrency): { off: bigint; fraction: Fraction } {
  const value = scaled(request?.value, 2);
  if (!['percent', 'amount'].includes(request?.kind) || value === null || value <= 0n) {
    throw problem('Chegirma foiz yoki summa bo‘lib, 0 dan katta bo‘lishi kerak.', key);
  }
  let off: bigint;
  if (request.kind === 'percent') {
    if (value >= 10000n) throw problem('Chegirma foizi 100 dan kichik bo‘lishi kerak.', key);
    off = roundDivide(base * value, 10000n);
  } else {
    off = value;
  }
  if (off <= 0n) throw problem(`${what} uchun chegirma ${currency === 'USD' ? '$0.00 ga' : '0 so‘mga'} yaxlitlandi: kattaroq qiymat kiriting.`, key);
  if (off >= base) throw problem(`${what} uchun chegirma summadan kam bo‘lishi kerak (${inCurrency(base, currency)}).`, key);
  return { off, fraction: request.kind === 'percent' ? [value, 10000n] : [off, base] };
}

export interface PlanLineInput {
  key: number; label: string; quantity: string | number; price: string | number; discount?: DiscountRequest | null;
  /** What promotions took off this line's quantity × price, in so'm (F-11). */
  promoOff?: string | number | null;
}
/** `full` is quantity × price; `gross` is what is left after promotions, before discounts. */
export interface LineMoney { full: number; gross: number; total: number; net: number; tax: number; promoOff: number; saved: { line: number; receipt: number; amount: number }; }
export interface CartPlan {
  lines: Map<number, LineMoney>; total: number; net: number; tax: number; totalBefore: number;
  saved: { lines: number; receipt: number; amount: number };
  problem: { message: string; key: ProblemKey } | null;
}

/**
 * A cart's money after its discounts. `limit` is the most percent any one line may lose (its own
 * discount and its share of the receipt discount together); null means no limit (the owner).
 * `currency` is the receipt's own, for the messages.
 * A discount that cannot be given leaves the plain totals and says why in `problem`.
 */
export function planCart(lines: PlanLineInput[], receipt: DiscountRequest | null = null, tax: Partial<TaxSettings> = {}, limit: string | number | null = null, currency: CartCurrency = 'UZS'): CartPlan {
  const sorted = lines.map(line => {
    const full = roundDivide((scaled(line.quantity, 3) ?? 0n) * (scaled(line.price, 2) ?? 0n), 1000n);
    const promo = scaled(line.promoOff || '0', 2) ?? 0n;
    const promoOff = promo > full ? full : promo;
    return { ...line, full, promoOff, base: full - promoOff, lineOff: 0n, receiptOff: 0n, fraction: [0n, 1n] as Fraction };
  }).sort((a, b) => a.key - b.key);
  const result: CartPlan = { lines: new Map(), total: 0, net: 0, tax: 0, totalBefore: 0, saved: { lines: 0, receipt: 0, amount: 0 }, problem: null };
  try {
    for (const line of sorted) {
      if (isGiven(line.discount)) {
        const taken = cut(line.discount, line.base, `«${line.label}»`, line.key, currency);
        line.lineOff = taken.off;
        line.fraction = taken.fraction;
      }
    }
    let receiptFraction: Fraction = [0n, 1n];
    if (isGiven(receipt) && sorted.length) {
      const remaining = sorted.map(line => line.base - line.lineOff);
      const whole = remaining.reduce((sum, value) => sum + value, 0n);
      const taken = cut(receipt, whole, 'Chek', 'receipt', currency);
      receiptFraction = taken.fraction;
      const exact = remaining.map(value => taken.off * value);
      const shares = exact.map(value => value / whole);
      const order = exact.map((value, index) => [value % whole, index] as [bigint, number])
        .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : (b[0] > a[0] ? 1 : -1)));
      let extra = Number(taken.off - shares.reduce((sum, value) => sum + value, 0n));
      for (const [, index] of order) {
        if (extra <= 0) break;
        shares[index] += 1n;
        extra -= 1;
      }
      sorted.forEach((line, index) => {
        line.receiptOff = shares[index];
        // A line a promotion made free has nothing to share and takes nothing.
        if (remaining[index] && remaining[index] - shares[index] < 1n) {
          throw problem(`Chek chegirmasidan keyin «${line.label}» qatorida pul qolmaydi: chegirmani kamaytiring.`, 'receipt');
        }
      });
    }
    if (limit !== null && limit !== undefined && limit !== '') {
      const cap = scaled(limit, 2) ?? 0n;
      for (const line of sorted) {
        const [a, b] = line.fraction, [c, d] = receiptFraction;
        // 1 − (1 − a/b)(1 − c/d) ≤ cap/10000  ⇔  (b − a)(d − c)·10000 ≥ (10000 − cap)·b·d
        if ((b - a) * (d - c) * 10000n < (10000n - cap) * b * d) {
          const taken = b * d - (b - a) * (d - c);
          const shown = (taken * 10000n + b * d - 1n) / (b * d); // percent × 100, rounded up
          throw problem(
            `Chegirma chegarasi ${formatPercent(som(cap))}%: «${line.label}» uchun jami chegirma `
            + `${formatPercent(som(shown))}% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.`,
            isGiven(line.discount) ? line.key : 'receipt',
          );
        }
      }
    }
  } catch (error) {
    const key = (error as Partial<DiscountProblem>)?.discountKey;
    if (key === undefined) throw error;
    for (const line of sorted) { line.lineOff = 0n; line.receiptOff = 0n; }
    result.problem = { message: (error as Error).message, key };
  }
  let total = 0n, net = 0n, vat = 0n, before = 0n, savedLines = 0n, savedReceipt = 0n;
  for (const line of sorted) {
    const full = taxed(line.base, tax).total;
    const afterLine = taxed(line.base - line.lineOff, tax).total;
    const money = taxed(line.base - line.lineOff - line.receiptOff, tax);
    total += money.total; net += money.net; vat += money.tax; before += full;
    savedLines += full - afterLine; savedReceipt += afterLine - money.total;
    result.lines.set(line.key, {
      full: som(taxed(line.full, tax).total), gross: som(full), total: som(money.total), net: som(money.net), tax: som(money.tax),
      promoOff: som(line.promoOff),
      saved: { line: som(full - afterLine), receipt: som(afterLine - money.total), amount: som(full - money.total) },
    });
  }
  Object.assign(result, { total: som(total), net: som(net), tax: som(vat), totalBefore: som(before) });
  result.saved = { lines: som(savedLines), receipt: som(savedReceipt), amount: som(savedLines + savedReceipt) };
  return result;
}

/** The request body's form of a discount the cashier typed; null when there is none. */
export function discountPayload(discount: DiscountRequest | null | undefined): DiscountRequest | null {
  if (!isGiven(discount)) return null;
  const value = scaled(discount.value, 2);
  return value === null ? null : { kind: discount.kind, value: formatSum(value).replace(/ /g, '') };
}

/** A discount read back from a saved cart draft, or null when it is not one. */
export function parseDiscountRequest(value: unknown): DiscountRequest | null {
  const raw = value as Partial<DiscountRequest> | null;
  if (!raw || typeof raw !== 'object' || !['percent', 'amount'].includes(raw.kind as string) || typeof raw.value !== 'string' || raw.value.length > 20) return null;
  return { kind: raw.kind as DiscountKind, value: raw.value };
}

const amountOf = (value: unknown) => { const minor = scaled(value, 2); return minor === null ? 0 : som(minor); };
/** The discount a saved sale or line carries (version 1, money as strings). */
type SavedDiscount = { kind?: unknown; value?: unknown; lines?: unknown; line?: unknown; receipt?: unknown; amount?: unknown; total_before?: unknown };
const savedDiscount = (value: unknown): SavedDiscount | null =>
  value && typeof value === 'object' && !Array.isArray(value) && amountOf((value as SavedDiscount).amount) > 0 ? value as SavedDiscount : null;

/** What a saved sale says about its discounts, for receipts and documents. */
export function saleDiscountView(sale: { discount?: unknown } | null | undefined) {
  const discount = savedDiscount(sale?.discount);
  if (!discount) return null;
  return {
    totalBefore: amountOf(discount.total_before), lines: amountOf(discount.lines), receipt: amountOf(discount.receipt), amount: amountOf(discount.amount),
    receiptLabel: discount.kind === 'percent' ? `Chek chegirmasi ${formatPercent(discount.value)}%` : 'Chek chegirmasi',
  };
}
export function itemDiscountView(item: { total_price?: unknown; discount?: unknown } | null | undefined) {
  const discount = savedDiscount(item?.discount);
  if (!discount) return null;
  return {
    // The line before any discount: what quantity × price came to.
    gross: amountOf(item?.total_price) + amountOf(discount.amount),
    line: amountOf(discount.line),
    lineLabel: discount.kind === 'percent' ? `Chegirma ${formatPercent(discount.value)}%` : 'Chegirma',
  };
}

/** What voiding `quantity` more of a saved line gives back: its charged total shared out by quantity. */
export function voidRefund(item: { total_price?: unknown; quantity?: unknown; voided_quantity?: unknown } | null | undefined, quantity: unknown): number | null {
  const total = scaled(item?.total_price, 2), sold = scaled(item?.quantity, 3);
  const before = scaled(item?.voided_quantity ?? '0', 3) ?? 0n, extra = scaled(quantity, 3);
  if (total === null || !sold || extra === null || extra <= 0n) return null;
  const upTo = (count: bigint) => (count >= sold ? total : roundDivide(total * count, sold));
  return som(upTo(before + extra) - upTo(before));
}

/** The shop's limit as typed in the settings: 0 to 100, at most two decimals ("12,5" is fine). */
export function limitProblem(text: string) {
  const value = scaled(text, 2);
  if (!/^\s*\d{1,3}([.,]\d{0,2})?\s*$/.test(String(text ?? '')) || value === null || value > 10000n) return 'Foizni 0 dan 100 gacha kiriting (ko‘pi bilan ikki xona kasr).';
  return '';
}
export function limitPayload(text: string): string | null {
  if (limitProblem(text)) return null;
  const value = scaled(text, 2)!;
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
}

/** The cart's lines as planCart takes them; `override` puts a discount being typed on one line. */
export function cartPlanLines(
  items: { variantId: number; productName: string; variantName?: string; quantity: number | string; unitPrice: number | string; discount?: DiscountRequest | null }[],
  override: { variantId: number; discount: DiscountRequest | null } | null = null,
  promoOffs: Map<number, number> | null = null,
): PlanLineInput[] {
  return items.map(item => ({
    key: item.variantId, label: lineLabel(item.productName, item.variantName), quantity: item.quantity, price: item.unitPrice,
    discount: override && override.variantId === item.variantId ? override.discount : item.discount ?? null,
    promoOff: promoOffs?.get(item.variantId) ?? 0,
  }));
}

/** How a line is named in discount messages, as the server names it (sale_service.variant_label). */
export function lineLabel(productName: string, variantName?: string) {
  return variantName && variantName.toLowerCase() !== 'standart' && variantName !== productName ? `${productName} (${variantName})` : productName;
}
