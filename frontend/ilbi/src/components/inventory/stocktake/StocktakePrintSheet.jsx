import { formatDate, formatMoney, formatNumber } from '../../../utils/displayFormat';
import { differenceText, moneyMapText, scopeText } from './stocktakeModel';

const SIGNATURES = ['Komissiya raisi', 'Komissiya a’zosi', 'Komissiya a’zosi', 'Moddiy javobgar shaxs'];
const quantity = value => formatNumber(value || 0, 3);
const money = (value, currency) => (value == null ? '—' : formatMoney(Number(value), currency));

/**
 * The stocktake act ("inventarizatsiya dalolatnomasi") on A4, copied into an isolated
 * print frame by printInvoiceA4. Values are at cost for those who may see it,
 * otherwise at today's sale price.
 */
export default function StocktakePrintSheet({ id, document, lines, shopName, showCost }) {
  const summary = document.stocktake || {};
  const valueOf = line => (showCost ? line.difference_cost : line.difference_sale);
  const priceOf = line => (showCost ? line.cost_price : line.sale_price);
  const shortage = showCost ? document.stocktake_cost?.shortage : summary.shortage_sale;
  const surplus = showCost ? document.stocktake_cost?.surplus : summary.surplus_sale;
  return (
    <div id={id} style={{ display: 'none' }} aria-hidden="true">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: '9pt', color: '#4b5563' }}>{shopName}</div>
          <h1 style={{ fontSize: '16pt', margin: '4px 0' }}>Inventarizatsiya dalolatnomasi № {document.display_number}</h1>
          <div>Sana: {formatDate(document.completed_at || document.created_at, '')}</div>
        </div>
        {document.status !== 'completed' && (
          <div style={{ border: '2px solid #b91c1c', color: '#b91c1c', padding: '4px 10px', fontWeight: 700 }}>
            {document.status === 'cancelled' ? 'BEKOR QILINGAN' : 'QORALAMA — yakunlanmagan'}
          </div>
        )}
      </div>
      <div style={{ marginBottom: 10, lineHeight: 1.6 }}>
        <div>Qism: {scopeText(document)}</div>
        {document.note && <div>Izoh: {document.note}</div>}
        <div>Kutilgan — tovar sanalgan paytdagi tizim qoldig‘i. Farq — sanalgan minus kutilgan.</div>
      </div>
      <table>
        <thead>
          <tr>
            <th>№</th>
            <th>Tovar</th>
            <th>SKU / shtrix-kod</th>
            <th>Birlik</th>
            <th>Kutilgan</th>
            <th>Sanalgan</th>
            <th>Farq</th>
            <th>{showCost ? 'Asl narx' : 'Sotuv narxi'}</th>
            <th>Farq summasi</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={line.id}>
              <td className="text-center">{index + 1}</td>
              <td>{line.product_name}{line.variant_name ? ` / ${line.variant_name}` : ''}{line.note ? ` — ${line.note}` : ''}</td>
              <td>{line.sku}{line.barcode ? ` / ${line.barcode}` : ''}</td>
              <td className="text-center">{line.unit}</td>
              <td className="text-right">{quantity(line.expected_quantity)}</td>
              <td className="text-right">{quantity(line.quantity)}</td>
              <td className="text-right">{differenceText(line.difference)}</td>
              <td className="text-right">{money(priceOf(line), line.currency)}</td>
              <td className="text-right">{Number(line.difference) ? money(valueOf(line), line.currency) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="invoice-summary-block" style={{ marginTop: 10, textAlign: 'right', lineHeight: 1.6 }}>
        <div>Sanalgan tovarlar: <strong>{summary.counted_lines ?? lines.length}</strong></div>
        <div>Kamomad: <strong>{summary.shortage_lines ?? 0} ta tovar, {moneyMapText(shortage)}</strong></div>
        <div>Ortiqcha: <strong>{summary.surplus_lines ?? 0} ta tovar, {moneyMapText(surplus)}</strong></div>
        {showCost && <div>Natija (ortiqcha − kamomad): <strong>{moneyMapText(document.cost_totals)}</strong></div>}
        {!showCost && <div style={{ fontSize: '9pt' }}>Summalar bugungi sotuv narxida.</div>}
      </div>
      <div className="invoice-signatures-block" style={{ display: 'flex', gap: 24, marginTop: 36 }}>
        {SIGNATURES.map((label, index) => (
          <div key={`${label}-${index}`} style={{ flex: 1 }}>
            <div style={{ borderBottom: '1px solid #111827', height: 28 }} />
            <div style={{ fontSize: '9pt', color: '#4b5563', marginTop: 4 }}>{label} (F.I.Sh., imzo)</div>
          </div>
        ))}
      </div>
    </div>
  );
}
