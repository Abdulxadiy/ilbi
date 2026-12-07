/**
 * A receipt split between cash, card and credit (F-04), as the web till counts it.
 *
 * The parts must add up to the receipt's total to the tiyin, as the server checks.
 * Money is counted in whole tiyin, so 0.1 + 0.2 never drifts.
 */
export type PaymentKind = 'cash' | 'card' | 'debt';
export type PaymentParts = Record<PaymentKind, string>;
export const PAYMENT_KINDS: PaymentKind[] = ['cash', 'card', 'debt'];
export const EMPTY_PARTS: PaymentParts = Object.freeze({ cash: '', card: '', debt: '' }) as PaymentParts;
export const PART_LABELS: Record<PaymentKind, string> = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya' };

export interface MixedPlan {
  paid: number;
  left: number;
  debt: number;
  kinds: number;
  problem: string | null;
  payload: Partial<Record<PaymentKind, string>> | null;
}

const tiyin = (value: number | string) => Math.round(Number(value) * 100);

function text(tiyins: number): string {
  const sign = tiyins < 0 ? '-' : '';
  const whole = Math.abs(tiyins);
  const rest = whole % 100;
  return `${sign}${Math.floor(whole / 100)}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

function readPart(raw: unknown): { tiyin: number } | { error: string } {
  const value = String(raw ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  if (value === '') return { tiyin: 0 };
  if (!/^\d+(\.\d{0,2})?$/.test(value)) return { error: 'musbat son, ko‘pi bilan 2 xona kasr' };
  return { tiyin: tiyin(value) };
}

export function mixedPaymentPlan(parts: Partial<PaymentParts> | undefined, total: number): MixedPlan {
  const totalTiyin = tiyin(total || 0);
  const read = {} as Record<PaymentKind, number>;
  for (const kind of PAYMENT_KINDS) {
    const part = readPart(parts?.[kind]);
    if ('error' in part) {
      return { paid: 0, left: totalTiyin / 100, debt: 0, kinds: 0, payload: null, problem: `${PART_LABELS[kind]} summasi: ${part.error}.` };
    }
    read[kind] = part.tiyin;
  }
  const paid = PAYMENT_KINDS.reduce((sum, kind) => sum + read[kind], 0);
  const left = totalTiyin - paid;
  const used = PAYMENT_KINDS.filter(kind => read[kind] > 0);
  let problem: string | null = null;
  if (!used.length) problem = 'Naqd, karta yoki nasiya summasini kiriting.';
  else if (left > 0) problem = `Yana ${text(left)} so‘m taqsimlanishi kerak.`;
  else if (left < 0) problem = `Qismlar chekdan ${text(-left)} so‘m ko‘p.`;
  return {
    paid: paid / 100,
    left: left / 100,
    debt: read.debt / 100,
    kinds: used.length,
    problem,
    payload: problem ? null : Object.fromEntries(used.map(kind => [kind, text(read[kind])])),
  };
}

/** The parts with `kind` set to whatever the other two leave of the total (never below 0). */
export function fillRemainder(parts: Partial<PaymentParts> | undefined, total: number, kind: PaymentKind): PaymentParts {
  const others = PAYMENT_KINDS.filter(other => other !== kind).reduce((sum, other) => {
    const part = readPart(parts?.[other]);
    return sum + ('error' in part ? 0 : part.tiyin);
  }, 0);
  const rest = Math.max(0, tiyin(total || 0) - others);
  return { ...EMPTY_PARTS, ...parts, [kind]: rest ? text(rest) : '' };
}

/** A saved receipt's parts, `[{ kind, label, amount }]`: one for a single kind, a row each for a mix. */
export function receiptParts(sale: { payment_type?: string; payment_parts?: Record<string, unknown> | null; total_amount?: unknown }) {
  const parts = sale?.payment_parts;
  if (parts && typeof parts === 'object' && Object.keys(parts).length) {
    return PAYMENT_KINDS.filter(kind => Number(parts[kind]) > 0).map(kind => ({ kind, label: PART_LABELS[kind], amount: Number(parts[kind]) }));
  }
  const kind = (PAYMENT_KINDS as string[]).includes(String(sale?.payment_type)) ? sale.payment_type as PaymentKind : 'cash';
  return [{ kind, label: PART_LABELS[kind], amount: Number(sale?.total_amount) || 0 }];
}
