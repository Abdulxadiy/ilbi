// Till discounts (F-03), counted exactly as the server counts them (apps/sales/discounts.py),
// in whole tiyin with BigInt, so the till shows the total the receipt will carry.
//
// A line discount comes off quantity × price, less what promotions took off it (F-11, see
// promotions.js), as a percent of it or an amount for the whole line. A receipt discount comes
// off what is left and is shared among the lines in proportion, tiyin by tiyin: the largest
// remainders get the extra tiyin, ties go to the line with the smaller variant id. A line a
// promotion made free takes no share. VAT is worked out after the discount.

export const DISCOUNT_KINDS = [
  { id: 'percent', label: '%', name: 'foiz' },
  { id: 'amount', label: 'so‘m', name: 'summa' },
];

const roundDivide = (value, divisor) => (value + divisor / 2n) / divisor;

// "12.5" → 1250n at two places; a third digit rounds half up, as Decimal.quantize does.
export function scaled(value, places) {
  const text = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d*(\.\d*)?$/.test(text) || text === '' || text === '.') return null;
  const [whole = '0', fraction = ''] = text.split('.');
  const digits = fraction.padEnd(places + 1, '0');
  return BigInt((whole || '0') + digits.slice(0, places)) + (Number(digits[places]) >= 5 ? 1n : 0n);
}

const tiyin = (cents) => Number(cents) / 100;

function formatSum(cents) {
  const negative = cents < 0n;
  const value = negative ? -cents : cents;
  const whole = (value / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const fraction = value % 100n;
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction.toString().padStart(2, '0')}` : ''}`;
}

// The receipt's money in the server's words: "12 500 so‘m" or "$1,250.00".
function inCurrency(cents, currency) {
  if (currency !== 'USD') return `${formatSum(cents)} so‘m`;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${whole}.${(cents % 100n).toString().padStart(2, '0')}`;
}

export function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return String(Math.round(number * 100) / 100);
}

function taxed(amount, tax) {
  if (!tax?.is_vat_payer) return { net: amount, tax: 0n, total: amount };
  const rate = scaled(tax.vat_rate ?? '0', 2) ?? 0n;
  if (tax.price_includes_vat !== false) {
    const net = roundDivide(amount * 10000n, 10000n + rate);
    return { net, tax: amount - net, total: amount };
  }
  const vat = roundDivide(amount * rate, 10000n);
  return { net: amount, tax: vat, total: amount + vat };
}

class DiscountProblem extends Error {
  constructor(message, key) {
    super(message);
    this.key = key;
  }
}

// What a request takes off `base` tiyin. Throws DiscountProblem in the server's words.
function cut(request, base, what, key, currency) {
  const value = scaled(request?.value, 2);
  if (!['percent', 'amount'].includes(request?.kind) || value === null || value <= 0n) {
    throw new DiscountProblem('Chegirma foiz yoki summa bo‘lib, 0 dan katta bo‘lishi kerak.', key);
  }
  let off;
  if (request.kind === 'percent') {
    if (value >= 10000n) throw new DiscountProblem('Chegirma foizi 100 dan kichik bo‘lishi kerak.', key);
    off = roundDivide(base * value, 10000n);
  } else {
    off = value;
  }
  if (off <= 0n) throw new DiscountProblem(`${what} uchun chegirma ${currency === 'USD' ? '$0.00 ga' : '0 so‘mga'} yaxlitlandi: kattaroq qiymat kiriting.`, key);
  if (off >= base) throw new DiscountProblem(`${what} uchun chegirma summadan kam bo‘lishi kerak (${inCurrency(base, currency)}).`, key);
  // The share of the line it takes, as a fraction (numerator, denominator).
  const fraction = request.kind === 'percent' ? [value, 10000n] : [off, base];
  return { off, fraction };
}

const isGiven = (discount) => Boolean(discount && discount.value !== '' && discount.value !== null && discount.value !== undefined);

/**
 * Work out a cart's discounts.
 *
 * @param lines   [{ key: variant id, label, quantity, price, discount: { kind, value } | null,
 *                  promoOff: what promotions took off quantity × price (so‘m), optional }]
 * @param receipt { kind, value } | null
 * @param tax     { is_vat_payer, vat_rate, price_includes_vat }
 * @param limit   most percent any one line may lose (null: no limit, the owner)
 * @param currency the receipt's own currency, for the messages
 * @returns { lines: Map(key → line money), total, totalBefore, saved: { lines, receipt, amount },
 *            problem: { message, key } | null }   key is a variant id, 'receipt' or null.
 *          totalBefore is before discounts but after promotions; a line's `full` is before both.
 */
export function planCart(lines, receipt = null, tax = {}, limit = null, currency = 'UZS') {
  const sorted = [...lines]
    .map((line) => {
      const full = roundDivide((scaled(line.quantity, 3) ?? 0n) * (scaled(line.price, 2) ?? 0n), 1000n);
      const promo = scaled(line.promoOff || '0', 2) ?? 0n;
      const promoOff = promo > full ? full : promo;
      return { ...line, full, promoOff, base: full - promoOff };
    })
    .sort((a, b) => Number(a.key) - Number(b.key));
  const result = { lines: new Map(), total: 0, totalBefore: 0, saved: { lines: 0, receipt: 0, amount: 0 }, problem: null };
  const plain = () => {
    let total = 0n;
    for (const line of sorted) {
      const money = taxed(line.base, tax);
      total += money.total;
      result.lines.set(line.key, { full: tiyin(taxed(line.full, tax).total), gross: tiyin(money.total), total: tiyin(money.total),
        net: tiyin(money.net), tax: tiyin(money.tax), saved: { line: 0, receipt: 0, amount: 0 }, lineOff: 0,
        promoOff: tiyin(line.promoOff) });
    }
    result.total = tiyin(total);
    result.totalBefore = tiyin(total);
    return result;
  };
  try {
    for (const line of sorted) {
      line.lineOff = 0n;
      line.fraction = [0n, 1n];
      if (isGiven(line.discount)) {
        const taken = cut(line.discount, line.base, `«${line.label}»`, line.key, currency);
        line.lineOff = taken.off;
        line.fraction = taken.fraction;
      }
      line.receiptOff = 0n;
    }
    let receiptFraction = [0n, 1n];
    if (isGiven(receipt) && sorted.length) {
      const remaining = sorted.map((line) => line.base - line.lineOff);
      const whole = remaining.reduce((sum, value) => sum + value, 0n);
      const taken = cut(receipt, whole, 'Chek', 'receipt', currency);
      receiptFraction = taken.fraction;
      const exact = remaining.map((value) => taken.off * value);
      const shares = exact.map((value) => value / whole);
      const order = exact.map((value, index) => [value % whole, index])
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
          throw new DiscountProblem(`Chek chegirmasidan keyin «${line.label}» qatorida pul qolmaydi: chegirmani kamaytiring.`, 'receipt');
        }
      });
    }
    if (limit !== null && limit !== undefined && limit !== '') {
      const cap = scaled(limit, 2) ?? 0n;
      for (const line of sorted) {
        const [a, b] = line.fraction;
        const [c, d] = receiptFraction;
        // 1 − (1 − a/b)(1 − c/d) ≤ cap/10000  ⇔  (b − a)(d − c)·10000 ≥ (10000 − cap)·b·d
        if ((b - a) * (d - c) * 10000n < (10000n - cap) * b * d) {
          const taken = b * d - (b - a) * (d - c);
          const shown = (taken * 10000n + b * d - 1n) / (b * d); // percent × 100, rounded up
          throw new DiscountProblem(
            `Chegirma chegarasi ${formatPercent(tiyin(cap))}%: «${line.label}» uchun jami chegirma `
            + `${formatPercent(tiyin(shown))}% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi.`,
            isGiven(line.discount) ? line.key : 'receipt',
          );
        }
      }
    }
  } catch (error) {
    if (!(error instanceof DiscountProblem)) throw error;
    plain();
    result.problem = { message: error.message, key: error.key };
    return result;
  }
  let total = 0n;
  let totalBefore = 0n;
  let savedLines = 0n;
  let savedReceipt = 0n;
  for (const line of sorted) {
    const full = taxed(line.base, tax).total;
    const afterLine = taxed(line.base - line.lineOff, tax).total;
    const money = taxed(line.base - line.lineOff - line.receiptOff, tax);
    total += money.total;
    totalBefore += full;
    savedLines += full - afterLine;
    savedReceipt += afterLine - money.total;
    result.lines.set(line.key, {
      full: tiyin(taxed(line.full, tax).total), gross: tiyin(full), total: tiyin(money.total), net: tiyin(money.net), tax: tiyin(money.tax),
      saved: { line: tiyin(full - afterLine), receipt: tiyin(afterLine - money.total), amount: tiyin(full - money.total) },
      lineOff: tiyin(line.lineOff), promoOff: tiyin(line.promoOff),
    });
  }
  result.total = tiyin(total);
  result.totalBefore = tiyin(totalBefore);
  result.saved = { lines: tiyin(savedLines), receipt: tiyin(savedReceipt), amount: tiyin(savedLines + savedReceipt) };
  return result;
}

// The request body's form of a discount the cashier typed; null when there is none.
export function discountPayload(discount) {
  if (!isGiven(discount)) return null;
  const value = scaled(discount.value, 2);
  if (value === null) return null;
  return { kind: discount.kind, value: formatSum(value).replace(/ /g, '') };
}

// What a saved sale says about its discounts, for receipts and documents.
export function saleDiscountView(sale) {
  const discount = sale?.discount;
  if (!discount || !(Number(discount.amount) > 0)) return null;
  return {
    totalBefore: Number(discount.total_before),
    lines: Number(discount.lines),
    receipt: Number(discount.receipt),
    amount: Number(discount.amount),
    receiptLabel: discount.kind === 'percent' ? `Chek chegirmasi ${formatPercent(discount.value)}%` : 'Chek chegirmasi',
  };
}

export function itemDiscountView(item) {
  const discount = item?.discount;
  if (!discount || !(Number(discount.amount) > 0)) return null;
  return {
    // The line before any discount: what quantity × price came to.
    gross: Number(item.total_price) + Number(discount.amount),
    line: Number(discount.line),
    lineLabel: discount.kind === 'percent' ? `Chegirma ${formatPercent(discount.value)}%` : 'Chegirma',
  };
}

// What voiding `quantity` more of a saved line gives back: the line's charged total (after
// its discounts) shared out by quantity, as the server's cumulative_item_amount does.
export function voidRefund(item, quantity) {
  const total = scaled(item?.total_price, 2);
  const sold = scaled(item?.quantity, 3);
  const before = scaled(item?.voided_quantity ?? '0', 3) ?? 0n;
  const extra = scaled(quantity, 3);
  if (total === null || !sold || extra === null || extra <= 0n) return null;
  const upTo = (count) => (count >= sold ? total : roundDivide(total * count, sold));
  return tiyin(upTo(before + extra) - upTo(before));
}

// How much of a saved line is still sold: 0.3 kg less 0.1 kg is 0.2, not 0.19999999999999998.
export function remainingQuantity(item) {
  return Math.round((Number(item?.quantity || 0) - Number(item?.voided_quantity || 0)) * 1000) / 1000;
}

// The shop's limit as typed in the settings: 0 to 100, at most two decimals ("12,5" is fine).
export function limitProblem(text) {
  const value = scaled(text, 2);
  const shape = /^\s*\d{1,3}([.,]\d{0,2})?\s*$/.test(String(text ?? ''));
  if (!shape || value === null || value > 10000n) return 'Foizni 0 dan 100 gacha kiriting (ko‘pi bilan ikki xona kasr).';
  return '';
}

// The limit as the server takes it ("12.50"), or null when it is not a valid limit.
export function limitPayload(text) {
  if (limitProblem(text)) return null;
  const value = scaled(text, 2);
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
}

