// Customer bonus points (F-10), as the server keeps them (backend apps/sales/bonus.py) and the web
// till shows them (frontend utils/bonus.js). The server owns the points: it says what a customer
// has, how much of this receipt they may cover and what the receipt earns. The phone only keeps
// the cashier from sending more than that, and shows what happened. Points are paid with as a part
// of the payment beside cash, card and credit (checkout/mixedPayment.ts), so a receipt that uses
// them is "mixed". Everything the server sends is read field by field: a figure that does not read
// counts as nothing, so a stale or broken answer can only mean "no points", never a wrong price.
import { formatPercent, scaled } from './discounts';

/** The customer's card as the till reads it. */
export interface BonusCard {
  found: boolean;
  counterparty: number | null;
  name: string;
  phone: string;
  balance: number;
  /** The most of this receipt these points may cover (0 until the receipt is known). */
  spendable: number;
  /** What this receipt earns when nothing is paid with points. */
  earns: number;
  percent: number | null;
  ruleName: string;
  canUse: boolean;
  rulesRunning: number;
}

export const EMPTY_CARD: BonusCard = Object.freeze({
  found: false, counterparty: null, name: '', phone: '', balance: 0, spendable: 0, earns: 0,
  percent: null, ruleName: '', canUse: false, rulesRunning: 0,
}) as BonusCard;

const row = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const money = (value: unknown): number | null => { const minor = scaled(value, 2); return minor === null ? null : Number(minor) / 100; };
const whole = (value: unknown): number | null => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);
const tiyin = (value: number) => Math.round(value * 100);

/** The server's answer about the customer in front of the till, read field by field. */
export function parseBonusCard(raw: unknown): BonusCard {
  const value = row(raw);
  if (!value) return EMPTY_CARD;
  const running = Number(value.rules_running);
  const card: BonusCard = {
    ...EMPTY_CARD,
    found: value.found === true || whole(value.counterparty) !== null,
    counterparty: whole(value.counterparty),
    name: typeof value.name === 'string' ? value.name : '',
    phone: typeof value.phone_number === 'string' ? value.phone_number : '',
    balance: money(value.balance) ?? 0,
    spendable: money(value.spendable) ?? 0,
    earns: money(value.earns) ?? 0,
    percent: value.earns_percent == null ? null : money(value.earns_percent),
    ruleName: typeof value.earns_rule === 'string' ? value.earns_rule : '',
    canUse: value.can_use === true,
    rulesRunning: Number.isSafeInteger(running) && running > 0 ? running : 0,
  };
  // A card with no customer carries no balance to spend.
  return card.found ? card : { ...EMPTY_CARD, canUse: card.canUse, rulesRunning: card.rulesRunning };
}

/**
 * The most of a receipt of `total` the customer may pay with points: never more than the
 * balance, never more than the share the shop allows. The server answers the same and checks
 * it again when the sale is sent.
 */
export function spendableBonus(balance: number, total: number, maxPercent: number | null | undefined): number {
  const left = tiyin(balance || 0);
  if (left <= 0) return 0;
  const asked = maxPercent == null ? 100 : Number(maxPercent);
  const share = Number.isFinite(asked) ? Math.max(0, Math.min(100, asked)) : 100;
  return Math.min(left, Math.floor((tiyin(total || 0) * share) / 100)) / 100;
}

/** What a receipt of `total` earns at `percent` when `spent` of it was paid with points. */
export function earnedBonus(total: number, spent: number, percent: number | null | undefined): number {
  const rate = Number(percent);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const base = tiyin(total || 0) - tiyin(spent || 0);
  if (base <= 0) return 0;
  return Math.round((base * rate) / 100) / 100;
}

/** What the till says a receipt will earn: the server's figure until points are typed. */
export function earnsOnReceipt(card: BonusCard, total: number, spent: number): number {
  return spent > 0 ? earnedBonus(total, spent, card.percent) : card.earns;
}

/**
 * A receipt's bonus as the server saved it, or null. Both figures are in the receipt's own JSON,
 * so an old receipt prints the same way for ever.
 */
export function saleBonusView(sale: { bonus?: unknown; [key: string]: unknown } | null | undefined) {
  const saved = row(sale?.bonus);
  if (!saved) return null;
  const spent = money(saved.spent) ?? 0;
  const earned = money(saved.earned) ?? 0;
  if (spent <= 0 && earned <= 0) return null;
  const percent = saved.percent == null ? null : money(saved.percent);
  return {
    spent,
    earned,
    balanceAfter: money(saved.balance_after) ?? 0,
    percent,
    ruleName: typeof saved.rule_name === 'string' ? saved.rule_name : '',
    earnedLabel: `Bonus yig‘ildi${percent ? ` (${formatPercent(percent)}%)` : ''}`,
  };
}

/** The digits of a phone as the till sends them to look a customer up (last 9). */
export function phoneQuery(raw: unknown) {
  return String(raw ?? '').replace(/\D/g, '').slice(-9);
}
