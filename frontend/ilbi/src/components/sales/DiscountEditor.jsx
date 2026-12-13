import React from 'react';
import { Percent, X } from 'lucide-react';

import PriceInput from '../common/PriceInput';
import { DISCOUNT_KINDS } from '../../utils/discounts.js';
import { formatNumber, formatUSD } from '../../utils/displayFormat';

const chip = (active) => ({
  padding: '3px 8px',
  border: 'none',
  borderRadius: 4,
  background: active ? 'var(--primary)' : 'transparent',
  color: active ? 'var(--primary-foreground)' : 'var(--text-secondary)',
  fontSize: 11,
  fontWeight: 700,
  cursor: 'pointer',
});

/** "% Chegirma" (or just "%" where room is short) until a discount is asked for. */
export function AddDiscountButton({ label, onClick, text = 'Chegirma' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: chegirma berish`}
      title="Chegirma berish (foiz yoki summa)"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: text ? '3px 8px' : '5px 7px',
        borderRadius: 'var(--radius-xs)',
        border: '1px dashed var(--border-card)',
        background: 'transparent',
        color: 'var(--text-secondary)',
        fontSize: 11,
        fontWeight: 600,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      <Percent size={text ? 11 : 13} />
      {text && <span>{text}</span>}
    </button>
  );
}

/**
 * One discount being typed: a percent or an amount, what it takes off, and the server's
 * words when it cannot be given. `discount` is `{ kind, value }`.
 */
export default function DiscountEditor({ id, label, title = 'Chegirma', discount, onChange, onRemove, saved = 0, problem = null, autoFocus = false, currency = 'UZS' }) {
  return (
    <div data-discount-editor={id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{title}:</span>
        <PriceInput
          id={`discount-${id}`}
          aria-label={`${label}: chegirma qiymati`}
          value={discount.value ?? ''}
          autoFocus={autoFocus}
          onChange={(event) => onChange({ ...discount, value: event.target.value })}
          placeholder="0"
          style={{
            width: 66,
            padding: '3px 6px',
            borderRadius: 'var(--radius-xs)',
            border: problem ? '1px solid var(--accent-rose)' : '1px solid var(--border-card)',
            background: 'var(--bg-input)',
            color: 'var(--text-primary)',
            fontSize: 12,
            fontWeight: 700,
            outline: 'none',
          }}
        />
        <div role="radiogroup" aria-label={`${label}: chegirma turi`} style={{ display: 'inline-flex', gap: 2, padding: 2, borderRadius: 6, background: 'rgba(255,255,255,0.05)' }}>
          {DISCOUNT_KINDS.map((kind) => (
            <button
              key={kind.id}
              type="button"
              role="radio"
              aria-checked={discount.kind === kind.id}
              aria-label={`Chegirma ${kind.name} bilan`}
              onClick={() => onChange({ ...discount, kind: kind.id })}
              style={chip(discount.kind === kind.id)}
            >
              {kind.id === 'amount' && currency === 'USD' ? '$' : kind.label}
            </button>
          ))}
        </div>
        {saved > 0 && (
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-emerald)', whiteSpace: 'nowrap' }}>
            −{currency === 'USD' ? formatUSD(saved) : `${formatNumber(saved)} UZS`}
          </span>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${label}: chegirmani olib tashlash`}
          title="Chegirmani olib tashlash"
          style={{ marginLeft: 'auto', border: 'none', background: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', padding: 2 }}
        >
          <X size={14} />
        </button>
      </div>
      {problem && (
        <div role="alert" style={{ fontSize: 11, color: 'var(--accent-rose)', fontWeight: 600, lineHeight: 1.35 }}>
          {problem}
        </div>
      )}
    </div>
  );
}
