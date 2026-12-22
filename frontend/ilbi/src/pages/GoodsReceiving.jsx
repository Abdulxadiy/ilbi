import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PackagePlus, Search } from 'lucide-react';
import { documentsApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import { formatDateTime, shopDayKey } from '../utils/displayFormat';
import { rangeOfChoice } from '../utils/dateRange.js';
import CustomSelect from '../components/common/CustomSelect';
import DateRangeFilter from '../components/common/DateRangeFilter';
import IlbiLoader from '../components/common/IlbiLoader';
import Pagination from '../components/common/Pagination';
import { STATUSES, serverTotalsText } from '../components/inventory/documents/documentModel';
import { usePermission } from '../components/inventory/documents/usePermission';
import { PAYMENT_FILTERS, paymentBadge, paymentFilterParams } from '../components/inventory/suppliers/supplierMoney';
import ReceivingSheet from '../components/inventory/receiving/ReceivingSheet';
import { receivingPath } from '../components/inventory/receiving/receivingModel';
import '../components/inventory/receiving/receiving.css';

const STATUS_OPTIONS = [{ value: 'all', label: 'Barcha holatlar' }, ...Object.entries(STATUSES).map(([value, meta]) => ({ value, label: meta.label }))];

/** Every delivery (an intake document), newest first, with the sheet one click away. */
function ReceivingList() {
  const navigate = useNavigate();
  const can = usePermission();
  const { activeTenant } = useTenant();
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [payment, setPayment] = useState('all');
  const [days, setDays] = useState({ preset: 'all', dateFrom: '', dateTo: '' });
  const settledSearch = useDebouncedValue(search.trim());
  const showCost = can('catalog.view_cost_price');
  const showSupplier = can('inventory.view_supplier');
  const range = rangeOfChoice(days.preset, days.dateFrom, days.dateTo, shopDayKey());
  const chooseRange = (picked, { preset = 'custom' } = {}) => setDays({
    preset, dateFrom: preset === 'custom' ? picked.dateFrom : '', dateTo: preset === 'custom' ? picked.dateTo : '',
  });
  const filters = { kind: 'intake', status, search: settledSearch, date_from: range.dateFrom || undefined, date_to: range.dateTo || undefined,
    ...(showSupplier ? paymentFilterParams(payment) : {}) };
  const list = usePaginatedList(documentsApi.list, filters, { tenantId: activeTenant?.id });
  const columns = 7 + (showSupplier ? 2 : 0) + (showCost ? 1 : 0);

  return (
    <div className="receiving-page" data-testid="receiving-list">
      <div className="receiving-topbar">
        <div className="receiving-title">
          <h2>Tovar qabul qilish</h2>
          <span className="receiving-crumb">» Qabullar ro‘yxati</span>
        </div>
        {can('inventory.add_stock_intake') && (
          <button type="button" className="btn btn-primary" onClick={() => navigate(receivingPath())}>
            <PackagePlus size={16} /> Yangi qabul
          </button>
        )}
      </div>

      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          <div style={{ position: 'relative' }}>
            <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search}
              placeholder="Raqam, faktura, izoh yoki ta’minotchi" aria-label="Qabul qidirish"
              onChange={event => setSearch(event.target.value)} />
          </div>
          <CustomSelect value={status} onChange={value => setStatus(String(value))} options={STATUS_OPTIONS} fullWidth aria-label="Holat" />
          {showSupplier && (
            <CustomSelect value={payment} onChange={value => setPayment(String(value))} options={PAYMENT_FILTERS} fullWidth aria-label="Nasiya yoki naqd" />
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
          <DateRangeFilter value={range} preset={days.preset} onChange={chooseRange} allowAll label="Sana" />
          <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
            Topildi: <strong style={{ color: 'var(--text-primary)' }}>{list.loading ? '…' : list.total}</strong> ta qabul
          </span>
        </div>
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        {list.error && <div role="alert" style={{ padding: 16 }}>{list.error.message}</div>}
        <div className="table-responsive">
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Raqam</th>
                <th>Holat</th>
                {showSupplier && <th>Ta’minotchi</th>}
                <th>Faktura</th>
                <th>Tovarlar</th>
                {showCost && <th>Qabul summasi</th>}
                {showSupplier && <th>Nasiya / naqd</th>}
                <th>Qabul qildi</th>
                <th>Sana</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.loading && !list.items.length && (
                <tr><td colSpan={columns} style={{ textAlign: 'center', padding: 28 }}><IlbiLoader size={40} inline /></td></tr>
              )}
              {!list.loading && !list.items.length && !list.error && (
                <tr><td colSpan={columns} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                  Qabul topilmadi. «Yangi qabul» tugmasi bilan birinchisini yarating.
                </td></tr>
              )}
              {list.items.map(row => {
                const statusMeta = STATUSES[row.status] || STATUSES.draft;
                const badge = paymentBadge(row);
                const open = () => navigate(receivingPath(row.id));
                return (
                  <tr key={row.id} style={{ cursor: 'pointer' }} tabIndex={0} onClick={open}
                    onKeyDown={event => { if (event.key === 'Enter') open(); }}>
                    <td><strong>{row.display_number}</strong></td>
                    <td>
                      <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: statusMeta.color, background: statusMeta.background }}>
                        {statusMeta.label}
                      </span>
                    </td>
                    {showSupplier && <td>{row.supplier_name || '—'}</td>}
                    <td>{row.invoice_number || '—'}</td>
                    <td>{row.lines_count}</td>
                    {showCost && <td style={{ whiteSpace: 'nowrap' }}>{serverTotalsText(row.cost_totals)}</td>}
                    {showSupplier && (
                      <td>
                        {badge ? (
                          <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', color: badge.color, background: badge.background }}>
                            {badge.label}
                          </span>
                        ) : '—'}
                      </td>
                    )}
                    <td>{row.created_by_name}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(row.completed_at || row.created_at)}</td>
                    <td style={{ color: 'var(--primary)', fontWeight: 700, whiteSpace: 'nowrap' }}>{row.status === 'draft' ? 'Davom ettirish' : 'Ochish'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {list.total > 20 && (
          <div style={{ padding: 12 }}>
            <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function GoodsReceiving() {
  const { documentId } = useParams();
  if (documentId === 'new') return <ReceivingSheet key="sheet" documentId={null} />;
  // One sheet survives the switch from /new to /:id after the first save.
  if (documentId) return <ReceivingSheet key="sheet" documentId={Number(documentId)} />;
  return <ReceivingList />;
}
