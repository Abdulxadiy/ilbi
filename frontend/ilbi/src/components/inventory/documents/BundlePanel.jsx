import { Boxes, TriangleAlert } from 'lucide-react';
import { formatNumber } from '../../../utils/displayFormat';
import { moneyText } from './documentModel';

/**
 * What a bundle document moves (F-12): the recipe's components, their quantity for the whole
 * document, and what the shop holds of each.
 *
 * A draft reads the recipe as it stands right now, so the person always sees what completing
 * would do. A completed document shows what actually moved, even if the recipe changed later.
 * `changed` means the draft was written against an older recipe: the server refuses to
 * complete it until it is saved again, so the warning says exactly that.
 */
export default function BundlePanel({ bundle, costs, kind, status, currency = 'UZS' }) {
  if (!bundle) return null;
  const components = bundle.components || [];
  const costByVariant = new Map((costs || []).map(row => [row.variant, row.cost]));
  const done = status === 'completed';
  const short = !done && components.filter(row => Number(row.stock) < Number(row.quantity));
  const total = components.reduce((sum, row) => {
    const cost = costByVariant.get(row.variant);
    return cost == null || sum == null ? null : sum + Math.round(Number(cost) * 100);
  }, 0);

  return (
    <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }} data-testid="bundle-panel">
      <div style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <Boxes size={18} aria-hidden="true" />
        <strong>{done ? 'Nima ko‘chdi' : kind === 'assemble' ? 'Nima ishlatiladi' : 'Nima qaytadi'}</strong>
        <small style={{ color: 'var(--text-muted)' }}>
          {done
            ? 'Yakunlangan hujjat o‘zida saqlaydi: keyin tarkib o‘zgarsa ham bu ro‘yxat o‘zgarmaydi.'
            : 'To‘plam tarkibidan olinadi. Hujjat yakunlanganda shu miqdorlar ko‘chadi.'}
        </small>
      </div>

      {bundle.error && (
        <div role="alert" style={{ padding: '12px 18px', borderTop: '1px solid var(--border-subtle)' }}>
          {bundle.error}
        </div>
      )}

      {bundle.changed && (
        <div role="alert" data-testid="bundle-changed" style={{
          padding: '12px 18px', borderTop: '1px solid var(--border-subtle)',
          display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--accent-amber, #b45309)',
        }}>
          <TriangleAlert size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            To‘plam tarkibi bu qoralama tuzilgandan keyin o‘zgargan. Yuqoridagi yangi tarkibni ko‘rib,
            “Qoralamani saqlash” bosing — shundan keyin yakunlash mumkin.
          </span>
        </div>
      )}

      {Boolean(short && short.length) && (
        <div role="alert" data-testid="bundle-short" style={{ padding: '12px 18px', borderTop: '1px solid var(--border-subtle)' }}>
          Omborda yetmaydi: {short.map(row => `${row.name} (${formatNumber(row.stock, 3)} / ${formatNumber(row.quantity, 3)})`).join(', ')}.
        </div>
      )}

      <div className="table-responsive">
        <table className="data-table" data-testid="bundle-components">
          <thead>
            <tr>
              <th>Tovar</th>
              <th>{kind === 'assemble' ? 'Ishlatiladi' : 'Qaytadi'}</th>
              {!done && <th>Omborda</th>}
              {costByVariant.size > 0 && <th>Qiymat</th>}
            </tr>
          </thead>
          <tbody>
            {!components.length && (
              <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                To‘plamni tanlang.
              </td></tr>
            )}
            {components.map(row => (
              <tr key={row.variant}>
                <td>{row.name}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {formatNumber(row.quantity, 3)} <small>{row.unit}</small>
                  {row.per_bundle && <div><small style={{ color: 'var(--text-muted)' }}>bittasiga {formatNumber(row.per_bundle, 3)}</small></div>}
                </td>
                {!done && (
                  <td style={{ whiteSpace: 'nowrap', color: Number(row.stock) < Number(row.quantity) ? 'var(--accent-rose)' : undefined }}>
                    {formatNumber(row.stock, 3)} <small>{row.unit}</small>
                  </td>
                )}
                {costByVariant.size > 0 && (
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {costByVariant.get(row.variant) != null
                      ? moneyText(Math.round(Number(costByVariant.get(row.variant)) * 100), currency)
                      : '—'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {costByVariant.size > 0 && components.length > 0 && (
        <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border-subtle)', textAlign: 'right' }}>
          Jami qiymat: <strong data-testid="bundle-total">{total == null ? '—' : moneyText(total, currency)}</strong>
        </div>
      )}
    </div>
  );
}
