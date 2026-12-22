import { termsLabel } from '../suppliers/supplierTerms';
import { formatDate, formatNumber } from '../../../utils/displayFormat';
import { KINDS, REASONS, lineCost, lineCostTotal, moneyText } from './documentModel';

const reasonLabel = value => REASONS.find(reason => reason.value === value)?.label || '';
const quantityText = value => formatNumber(value || 0, 3);
const dateText = value => formatDate(value, '');

function signatures(kind) {
  if (kind === 'write_off') return ['Komissiya a’zosi', 'Komissiya a’zosi', 'Tasdiqlayman (rahbar)'];
  if (kind === 'supplier_return') return ['Topshirdi (do‘kon)', 'Qabul qildi (ta’minotchi)'];
  return ['Topshirdi (ta’minotchi)', 'Qabul qildi (do‘kon)'];
}

/**
 * The A4 sheet copied into an isolated print frame. Text only, no app styles;
 * the frame supplies borders and fonts (see printInvoiceA4).
 */
export default function DocumentPrintSheet({ id, document, lines, shopName, showCost, showSupplier, totals }) {
  const kind = document.kind;
  const out = kind !== 'intake';
  const title = `${KINDS[kind]?.title || 'Ombor hujjati'} № ${document.display_number}`;
  const date = document.completed_at || document.created_at;
  return (
    <div id={id} style={{ display: 'none' }} aria-hidden="true">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: '9pt', color: '#4b5563' }}>{shopName}</div>
          <h1 style={{ fontSize: '16pt', margin: '4px 0' }}>{title}</h1>
          <div>Sana: {dateText(date)}</div>
        </div>
        {document.status !== 'completed' && (
          <div style={{ border: '2px solid #b91c1c', color: '#b91c1c', padding: '4px 10px', fontWeight: 700 }}>
            {document.status === 'cancelled' ? 'BEKOR QILINGAN' : 'QORALAMA — yakunlanmagan'}
          </div>
        )}
      </div>
      <div style={{ marginBottom: 10, lineHeight: 1.6 }}>
        {showSupplier && document.supplier_name && (
          <div>Ta’minotchi: <strong>{document.supplier_name}</strong>{document.supplier_tax_id ? ` (STIR ${document.supplier_tax_id})` : ''}</div>
        )}
        {showSupplier && document.payment_terms && document.supplier_name && <div>Olingan: {termsLabel(document.payment_terms).toLowerCase()}</div>}
        {document.invoice_number && (
          <div>Faktura (nakladnoy): № {document.invoice_number}{document.invoice_date ? `, ${dateText(document.invoice_date)}` : ''}</div>
        )}
        {document.note && <div>Izoh: {document.note}</div>}
      </div>
      <table>
        <thead>
          <tr>
            <th>№</th>
            <th>Tovar</th>
            <th>SKU / shtrix-kod</th>
            <th>Birlik</th>
            <th>Miqdor</th>
            {showCost && <th>Asl narx</th>}
            {showCost && <th>Summa</th>}
            <th>{out ? 'Partiya' : 'Partiya / muddat'}</th>
            {kind === 'write_off' && <th>Sabab</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const cost = lineCost(line, kind);
            const sum = lineCostTotal(line, kind);
            return (
              <tr key={line.key}>
                <td className="text-center">{index + 1}</td>
                <td>{line.productName}{line.variantName ? ` / ${line.variantName}` : ''}{line.note ? ` — ${line.note}` : ''}</td>
                <td>{line.sku}{line.barcode ? ` / ${line.barcode}` : ''}</td>
                <td className="text-center">{line.unit}</td>
                <td className="text-right">{quantityText(line.quantity)}</td>
                {showCost && <td className="text-right">{cost != null ? moneyText(cost, line.currency) : '—'}</td>}
                {showCost && <td className="text-right">{sum != null ? moneyText(sum, line.currency) : '—'}</td>}
                <td>{out ? (line.batchLabel || '') : [line.batchCode, line.expiresOn].filter(Boolean).join(' · ')}</td>
                {kind === 'write_off' && <td>{reasonLabel(line.reason)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="invoice-summary-block" style={{ marginTop: 10, textAlign: 'right', lineHeight: 1.6 }}>
        <div>Qatorlar soni: <strong>{lines.length}</strong></div>
        {showCost && Object.entries(totals.cost).map(([currency, amount]) => (
          <div key={currency}>Jami ({currency}): <strong>{moneyText(amount, currency)}</strong></div>
        ))}
      </div>
      <div className="invoice-signatures-block" style={{ display: 'flex', gap: 24, marginTop: 36 }}>
        {signatures(kind).map((label, index) => (
          <div key={`${label}-${index}`} style={{ flex: 1 }}>
            <div style={{ borderBottom: '1px solid #111827', height: 28 }} />
            <div style={{ fontSize: '9pt', color: '#4b5563', marginTop: 4 }}>{label} (F.I.Sh., imzo)</div>
          </div>
        ))}
      </div>
    </div>
  );
}
