import { Link } from 'react-router-dom';
import IlbiLoader from '../common/IlbiLoader';
import Pagination from '../common/Pagination';
import { formatDateTime, formatMoney } from '../../utils/displayFormat';

/** Where "Eski savdolar" opens with only this customer's receipts. */
const legacyReceiptsPath = name => `/sales/archive?customer=${encodeURIComponent(String(name || '').trim())}`;

/**
 * A customer's receipts from the shop's previous program, in the customer's purchases window.
 * The old program kept only the customer's name on a receipt, so they are found by that name;
 * they are history only and never change the customer's debt.
 */
export default function CustomerLegacyReceipts({ list, customerName }) {
  const totals = list.summary?.totals || [];
  return (
    <div data-testid="customer-legacy-receipts">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10, fontSize: 12.5, color: 'var(--text-secondary)' }}>
        <span>
          Oldingi dasturdagi cheklar, faqat ko‘rish uchun: qarzga ta’sir qilmaydi.
          {totals.length > 0 && ` Jami: ${totals.map(row => formatMoney(row.total, row.currency)).join(' · ')}.`}
        </span>
        <Link to={legacyReceiptsPath(customerName)} style={{ fontWeight: 700, color: 'var(--primary)' }}>
          “Eski savdolar”da ochish
        </Link>
      </div>
      {list.loading ? (
        <div style={{ padding: 40, textAlign: 'center' }}><IlbiLoader label="Eski cheklar yuklanmoqda..." /></div>
      ) : list.items.length === 0 ? (
        <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>Eski cheklar yo‘q</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '52vh', overflowY: 'auto' }}>
          {list.items.map(sale => (
            <div key={sale.id} data-testid="customer-legacy-receipt" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 14px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}>
              <div>
                <div style={{ fontWeight: 700 }}>Chek {sale.number}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {formatDateTime(sale.sold_at)} · {sale.items_count} ta tovar{sale.cashier ? ` · ${sale.cashier}` : ''}
                </div>
              </div>
              <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <div style={{ fontWeight: 800 }}>{formatMoney(sale.total, sale.currency)}</div>
                {Number(sale.returned_amount) > 0 && (
                  <div style={{ fontSize: 12, color: 'var(--accent-amber)' }}>Qaytarilgan: {formatMoney(sale.returned_amount, sale.currency)}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />
    </div>
  );
}
