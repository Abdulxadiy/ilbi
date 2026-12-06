import { Info } from 'lucide-react';
import { formatMoney, formatNumber } from '../../utils/displayFormat';
import { percentText } from '../../utils/periodReport';

/** A figure in a table cell: zero is muted, a loss is red; som whole unless they have tiyin. */
export function Figure({ value, currency, count = false }) {
  const number = Number(value);
  if (!number) return <span style={{ color: 'var(--text-muted)' }}>0</span>;
  const text = count ? formatNumber(number, 0) : formatNumber(number, 2, currency === 'USD' ? 2 : 0);
  return <span style={number < 0 ? { color: 'var(--danger, #b91c1c)' } : undefined}>{text}</span>;
}

export function SummaryCard({ title, value, currency, note, tone }) {
  const negative = Number(value) < 0;
  return (
    <div className="glass-card" style={{ padding: 16, display: 'grid', gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>{title}</span>
      <strong style={{ fontSize: 22, lineHeight: 1.2, color: negative ? 'var(--danger, #b91c1c)' : tone || 'var(--text-primary)', overflowWrap: 'anywhere' }}>
        {formatMoney(value, currency)}
      </strong>
      {note && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{note}</span>}
    </div>
  );
}

/** A share of the whole as a short bar and a percent. */
export function ShareBar({ share }) {
  const width = Math.max(0, Math.min(100, Number(share || 0) * 100));
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end' }}>
      <span aria-hidden="true" style={{ width: 56, height: 6, borderRadius: 3, background: 'var(--bg-chip)', overflow: 'hidden' }}>
        <span style={{ display: 'block', width: `${width}%`, height: '100%', background: 'var(--primary)' }} />
      </span>
      <span style={{ minWidth: 46, textAlign: 'right' }}>{percentText(share)}</span>
    </span>
  );
}

/** "Qanday hisoblanadi?": how each figure is counted, as the server explains it. */
export function ReportNotes({ notes }) {
  return (
    <details className="glass-card" style={{ padding: '12px 16px' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
        <Info size={16} aria-hidden="true" /> Qanday hisoblanadi?
      </summary>
      <dl style={{ display: 'grid', gap: 8, margin: '12px 0 0' }}>
        {(notes || []).map(note => (
          <div key={note.label}>
            <dt style={{ fontWeight: 700 }}>{note.label}</dt>
            <dd style={{ margin: 0, color: 'var(--text-secondary)' }}>{note.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function Panel({ title, note, children, testId }) {
  return (
    <section className="glass-card" style={{ padding: 0, overflow: 'hidden', minWidth: 0 }} data-testid={testId}>
      <header style={{ padding: '12px 16px', display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid var(--border-subtle)' }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>{title}</h3>
        {note && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{note}</span>}
      </header>
      {children}
    </section>
  );
}

/**
 * A plain report table. columns: `{ key, label, align, wrap, render(row), total }`; `total` is
 * what the column shows on the totals row (left out: empty).
 */
export function ReportTable({ columns, rows, empty, totalsLabel, minWidth = 480, testId }) {
  const cell = column => ({ textAlign: column.align || 'left', whiteSpace: column.wrap ? 'normal' : 'nowrap' });
  return (
    <div className="table-responsive">
      <table className="data-table" style={{ width: '100%', minWidth }} data-testid={testId}>
        <thead>
          <tr>{columns.map(column => <th key={column.key} style={{ ...cell(column), whiteSpace: 'nowrap' }}>{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {!rows.length && (
            <tr><td colSpan={columns.length} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>{empty}</td></tr>
          )}
          {rows.map((row, index) => (
            <tr key={row.key ?? index}>
              {columns.map(column => <td key={column.key} style={cell(column)}>{column.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
        {totalsLabel && rows.length > 0 && (
          <tfoot>
            <tr style={{ background: 'var(--bg-surface)' }}>
              {columns.map((column, index) => (
                <td key={column.key} style={{ ...cell(column), fontWeight: 800 }}>
                  {index === 0 ? totalsLabel : column.total ?? ''}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
