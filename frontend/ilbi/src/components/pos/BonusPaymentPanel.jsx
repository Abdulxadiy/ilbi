import React from 'react';
import { Gift, Sparkles } from 'lucide-react';
import { formatNumber } from '../../utils/displayFormat';
import { earnedBonus } from '../../utils/bonus';

/**
 * The customer's bonus points at the till (F-10): what they have, how much of this receipt
 * the points may cover, and what the receipt will earn.
 *
 * "Ballarni ishlatish" fills the bonus part of the payment, which switches the receipt to
 * parts (F-04) so the rest is still paid in cash or by card. The server checks the balance
 * and the shop's cap again when the sale is sent.
 */
export default function BonusPaymentPanel({ card, rulesRunning = 0, customerChosen, total, spent, onUse }) {
  // The shop's running tiers come from the till's settings, so the window knows about points
  // before a customer is chosen; the card repeats them once it is read.
  const running = Number(rulesRunning) || card?.rulesRunning || 0;
  const nothingToShow = !running && !(card?.balance > 0);
  if (!customerChosen) {
    // Without a customer there is nobody to put the points on; say so only where the shop
    // actually gives them.
    if (!running) return null;
    return (
      <div
        data-testid="bonus-panel"
        style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px',
          borderRadius: 'var(--radius-sm)', background: 'rgba(var(--accent-rgb, 99, 102, 241), 0.08)',
          color: 'var(--text-secondary)', fontSize: 13,
        }}
      >
        <Sparkles size={14} aria-hidden="true" />
        <span>Bonus ball uchun mijozni tanlang.</span>
      </div>
    );
  }
  if (nothingToShow) return null;
  const canUse = card.canUse && card.spendable > 0;
  // The server answers what a receipt earns when nothing is paid with points; the part
  // paid with them earns nothing, so the till works the figure out again as it is typed.
  const earns = spent > 0 ? earnedBonus(total, spent, card.percent) : card.earns;
  return (
    <div
      data-testid="bonus-panel"
      style={{
        display: 'grid', gap: 8, padding: '12px 14px', borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--border-card)', background: 'var(--bg-card-subtle, transparent)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700 }}>
          <Gift size={15} aria-hidden="true" /> Bonus ball
        </span>
        <span data-testid="bonus-balance" style={{ fontSize: 14, fontWeight: 800, color: 'var(--accent-emerald)' }}>
          Qoldiq: {formatNumber(card.balance)} so‘m
        </span>
      </div>
      {spent > 0 ? (
        <div data-testid="bonus-used" style={{ fontSize: 13, color: 'var(--accent-emerald)', fontWeight: 600 }}>
          Bu chekda ishlatiladi: {formatNumber(spent)} so‘m
        </div>
      ) : canUse ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="bonus-use"
            onClick={() => onUse(String(card.spendable))}
            style={{
              padding: '6px 12px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', borderRadius: 8,
              border: '1px solid var(--accent-emerald)', background: 'transparent', color: 'var(--accent-emerald)',
            }}
          >
            Ballarni ishlatish ({formatNumber(card.spendable)} so‘m)
          </button>
          {card.spendable < card.balance && (
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Bu chekda ko‘pi bilan shuncha ishlatiladi.
            </span>
          )}
        </div>
      ) : card.balance > 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
          {card.canUse ? 'Bu chekda ball ishlatilmaydi.' : 'Ball bilan to‘lash uchun ruxsat yo‘q.'}
        </div>
      ) : null}
      {earns > 0 && total > 0 && (
        <div data-testid="bonus-earns" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Bu chekdan {formatNumber(earns)} so‘m ball yig‘iladi
          {card.percent ? ` (${card.percent}%${card.ruleName ? `, «${card.ruleName}»` : ''})` : ''}
          {spent > 0 ? '; ball bilan to‘langan qism ball keltirmaydi.' : '.'}
        </div>
      )}
    </div>
  );
}
