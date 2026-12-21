import IlbiLoader from '../common/IlbiLoader';
import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { inventoryApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useTenant } from '../../context/TenantContext';
import { useDebouncedValue, usePaginatedList } from '../../hooks/usePaginatedList';
import Pagination from '../common/Pagination';
import CustomSelect from '../common/CustomSelect';
import { formatNumber } from '../../utils/displayFormat';

const STATUSES = { all: 'Barcha partiyalar', expired: 'Muddati o‘tgan', soon: '30 kun ichida tugaydi', valid: 'Muddati yetarli', unknown: 'Muddati kiritilmagan' };
const PAGE_SIZE = 25;
export default function StockBatchesPanel() {
  const toast = useToast();
  const { activeTenant } = useTenant();
  const canViewSupplier = activeTenant?.is_owner || activeTenant?.permissions?.includes('inventory.view_supplier');

  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const settledSearch = useDebouncedValue(search.trim());
  // The server searches, filters and pages: a shop with thousands of batches never loads them all at once.
  const { items: batches, total, page, setPage, loading, error, summary } = usePaginatedList(
    inventoryApi.getBatches, { status, search: settledSearch },
    { tenantId: activeTenant?.id, pageSize: PAGE_SIZE },
  );
  useEffect(() => { if (error) toast.error(error.message || 'Partiyalarni yuklab bo‘lmadi.'); }, [error, toast]);
  const showCost = batches.some(batch => Object.hasOwn(batch, 'cost_price'));
  const expired = summary?.expired_count ?? 0;
  const soon = summary?.soon_count ?? 0;

  const tableHeaders = [
    'Mahsulot',
    'Partiya',
    ...(canViewSupplier ? ['Ta’minotchi'] : []),
    'Kirim sanasi',
    'Yaroqlilik sanasi',
    'Qoldiq',
    ...(showCost ? ['Asl narx'] : []),
    'Holat',
  ];

  return <div style={{ padding: 20 }}>
    <p role="status">Muddati o‘tgan: <strong>{expired}</strong> partiya. 30 kun ichida tugaydi: <strong>{soon}</strong> partiya.</p>
    <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Avval muddati ertaroq tugaydigan partiya sotiladi. Muddati o‘tgan tovar uchun kassada ogohlantirish chiqadi. Qoldig‘i 0 bo‘lgan partiyalar ko‘rsatilmaydi.</p>
    <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'center' }}>
      <input className="form-input" style={{ marginTop: 0 }} aria-label="Partiya qidirish" placeholder={canViewSupplier ? "Mahsulot, partiya raqami yoki ta’minotchi…" : "Mahsulot yoki partiya raqami…"} value={search} onChange={e => setSearch(e.target.value)} />
      <div style={{ minWidth: 200, flexShrink: 0 }}>
        <CustomSelect
          value={status}
          onChange={setStatus}
          options={Object.entries(STATUSES).map(([key, label]) => ({ value: key, label }))}
          size="md"
        />
      </div>
    </div>
    {loading ? <p><IlbiLoader label="Yuklanmoqda…" /></p> : <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ width: '100%', textAlign: 'left' }}>
      <thead><tr>{tableHeaders.map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{batches.map(batch => <tr key={batch.id}>
        <td>{batch.product_name} / {batch.variant_name}</td>
        <td>{batch.batch_code || '—'}</td>
        {canViewSupplier && (
          <td>
            {batch.supplier ? (
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '2px 8px',
                borderRadius: 6,
                background: 'rgba(var(--primary-rgb), 0.1)',
                color: 'var(--primary)',
                fontWeight: 600,
                fontSize: 12,
              }}>
                <Truck size={12} />
                {batch.supplier}
              </span>
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>—</span>
            )}
          </td>
        )}
        <td>{batch.received_on}</td>
        <td>{batch.expires_on || '—'}</td>
        <td>{formatNumber(Number(batch.quantity), 3)} {batch.unit}</td>
        {showCost && <td>{batch.cost_price ?? '—'} {batch.currency}</td>}
        <td style={{ color: batch.expiry_status === 'expired' ? 'var(--accent-rose)' : batch.expiry_status === 'soon' ? 'var(--accent-amber)' : undefined }}>{STATUSES[batch.expiry_status]}</td>
      </tr>)}</tbody>
    </table>{!batches.length && <p>Partiyalar topilmadi.</p>}</div>}
    <Pagination currentPage={page} totalItems={total} pageSize={PAGE_SIZE} onPageChange={setPage} />
  </div>;
}
