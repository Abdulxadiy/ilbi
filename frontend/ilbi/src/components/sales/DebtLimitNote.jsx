import React from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { debtLimitRows, debtLimitState, formatUzs } from '../../utils/debtLimit';

// The credit limit line under the customer in a credit (nasiya) checkout. The server checks
// the limit again when the sale is saved; this only tells the cashier before they press pay.
export default function DebtLimitNote({ customer, saleTotal }) {
  const state = debtLimitState(customer, saleTotal);
  if (!state) return null;
  const over = state.over > 0;
  const Icon = over ? AlertTriangle : ShieldCheck;
  return (
    <div
      data-testid="pos-debt-limit"
      role={over ? 'alert' : 'status'}
      style={{
        display: 'flex',
        gap: 10,
        alignItems: 'flex-start',
        padding: '10px 12px',
        borderRadius: 'var(--radius-sm, 10px)',
        border: `1px solid ${over ? 'var(--accent-amber)' : 'var(--border-card)'}`,
        background: over ? 'rgba(245, 158, 11, 0.08)' : 'var(--bg-input, rgba(255, 255, 255, 0.04))',
        fontSize: 12.5,
        lineHeight: 1.5,
        color: 'var(--text-secondary)',
      }}
    >
      <Icon size={16} style={{ flexShrink: 0, marginTop: 2, color: over ? 'var(--accent-amber)' : 'var(--accent-emerald)' }} />
      <div>
        <div>
          Nasiya limiti: <strong style={{ color: 'var(--text-primary)' }}>{formatUzs(state.limit)}</strong>
          {' · '}Yana berish mumkin: <strong style={{ color: 'var(--text-primary)' }}>{formatUzs(state.available)}</strong>
        </div>
        {over && (
          <div style={{ color: 'var(--accent-amber)', fontWeight: 600 }}>
            Bu savdo bilan qarz {formatUzs(state.after)} bo‘ladi va limitdan {formatUzs(state.over)} oshadi.
            Faqat qarz limitiga ruxsati bor xodim tasdiqlay oladi.
          </div>
        )}
      </div>
    </div>
  );
}

// The figures from the server's refusal, shown in the confirmation dialog.
export function DebtLimitFigures({ figures }) {
  return (
    <dl data-testid="debt-limit-figures" style={{ display: 'grid', gridTemplateColumns: 'auto auto', gap: '4px 16px', margin: 0 }}>
      {debtLimitRows(figures).map(([name, value], index, rows) => (
        <React.Fragment key={name}>
          <dt style={{ color: 'var(--text-muted)' }}>{name}</dt>
          <dd style={{ margin: 0, textAlign: 'right', fontWeight: index === rows.length - 1 ? 800 : 600, color: index === rows.length - 1 ? 'var(--accent-amber)' : 'var(--text-primary)' }}>
            {value}
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
