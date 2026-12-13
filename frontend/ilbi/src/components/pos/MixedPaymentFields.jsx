import React from 'react';
import { Banknote, CreditCard, Gift, Receipt } from 'lucide-react';
import PriceInput from '../common/PriceInput';
import { formatNumber } from '../../utils/displayFormat';
import { fillRemainder } from '../../utils/mixedPayment';

const PARTS = [
  { kind: 'cash', label: 'Naqd', icon: Banknote },
  { kind: 'card', label: 'Karta', icon: CreditCard },
  { kind: 'debt', label: 'Nasiya', icon: Receipt },
  // F-10: shown only where the customer has points to spend on this receipt.
  { kind: 'bonus', label: 'Bonus', icon: Gift, needsBonus: true },
];

const inputStyle = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--border-card)',
  background: 'var(--bg-input)',
  color: 'var(--text-primary)',
  fontSize: 15,
  fontWeight: 700,
  outline: 'none',
};

/**
 * One receipt paid in parts (F-04, F-10): cash, card, credit and the customer's bonus
 * points add up to the total. "Qolgani" puts whatever the others leave into that part,
 * and the bonus part never goes above what the customer may spend here (`maxBonus`).
 */
export default function MixedPaymentFields({ parts, onChange, total, plan, maxBonus = 0, currency = 'UZS' }) {
  const balanced = !plan.problem;
  const shown = PARTS.filter((part) => !part.needsBonus || maxBonus > 0 || Number(parts[part.kind]) > 0);
  return (
    <div data-testid="mixed-payment" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
        {shown.map(({ kind, label, icon: Icon }) => (
          <div key={kind}>
            <label
              htmlFor={`pos-mixed-${kind}`}
              style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--text-secondary)', marginBottom: 6 }}
            >
              <Icon size={14} aria-hidden="true" /> {label} ({currency})
            </label>
            <PriceInput
              id={`pos-mixed-${kind}`}
              aria-label={`${label} qismi`}
              data-api-field={`payments.${kind}`}
              value={parts[kind] ?? ''}
              onChange={(event) => onChange({ ...parts, [kind]: event.target.value })}
              placeholder="0"
              min={0}
              style={inputStyle}
            />
            <button
              type="button"
              onClick={() => onChange(fillRemainder(parts, total, kind, maxBonus))}
              style={{
                marginTop: 6, padding: '4px 8px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer',
                borderRadius: 6, border: '1px solid var(--border-subtle)', background: 'transparent',
                color: 'var(--text-secondary)',
              }}
            >
              Qolganini {label.toLowerCase()}ga
            </button>
          </div>
        ))}
      </div>
      <div
        role="status"
        data-testid="mixed-payment-left"
        style={{
          display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
          borderRadius: 'var(--radius-sm)',
          background: balanced ? 'rgba(var(--success-rgb), 0.1)' : 'rgba(245, 158, 11, 0.1)',
          color: balanced ? 'var(--accent-emerald)' : 'var(--accent-amber)',
          fontSize: 13, fontWeight: 600,
        }}
      >
        <span>Taqsimlandi: {formatNumber(plan.paid)} / {formatNumber(total)} {currency}</span>
        <span>{balanced ? 'Tayyor' : plan.problem}</span>
      </div>
    </div>
  );
}
