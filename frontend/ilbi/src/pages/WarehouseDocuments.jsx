import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { FilePlus2, Search, Truck } from 'lucide-react';
import { documentsApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import { formatDateTime, shopDayKey } from '../utils/displayFormat';
import { rangeFileName, rangeOfChoice } from '../utils/dateRange.js';
import CustomSelect from '../components/common/CustomSelect';
import DateRangeFilter from '../components/common/DateRangeFilter';
import ExcelExportButton from '../components/common/ExcelExportButton';
import IlbiLoader from '../components/common/IlbiLoader';
import Pagination from '../components/common/Pagination';
import DocumentEditor from '../components/inventory/documents/DocumentEditor';
import { KINDS, STATUSES, documentPath, serverTotalsText } from '../components/inventory/documents/documentModel';
import { usePermission } from '../components/inventory/documents/usePermission';
import { PAYMENT_FILTERS, paymentBadge, paymentFilterParams } from '../components/inventory/suppliers/supplierMoney';

const KIND_TABS = [{ value: 'all', label: 'Hammasi' }, ...Object.entries(KINDS).map(([value, meta]) => ({ value, label: meta.label }))];
const STATUS_OPTIONS = [{ value: 'all', label: 'Barcha holatlar' }, ...Object.entries(STATUSES).map(([value, meta]) => ({ value, label: meta.label }))];

function DocumentList() {
  const navigate = useNavigate();
  const can = usePermission();
  const { activeTenant } = useTenant();
  const [kind, setKind] = useState('all');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  // 'all', a preset of DateRangeFilter (it rolls over with the days) or 'custom' days.
  const [days, setDays] = useState({ preset: 'all', dateFrom: '', dateTo: '' });
  const [payment, setPayment] = useState('all');
  const settledSearch = useDebouncedValue(search.trim());
  const showCost = can('catalog.view_cost_price');
  const showSupplier = can('inventory.view_supplier');
  const range = rangeOfChoice(days.preset, days.dateFrom, days.dateTo, shopDayKey());
  const chooseRange = (picked, { preset = 'custom' } = {}) => setDays({
    preset, dateFrom: preset === 'custom' ? picked.dateFrom : '', dateTo: preset === 'custom' ? picked.dateTo : '',
  });
  const filters = {
    kind, status, search: settledSearch, date_from: range.dateFrom || undefined, date_to: range.dateTo || undefined,
    ...(showSupplier ? paymentFilterParams(payment) : {}),
  };
  const list = usePaginatedList(documentsApi.list, filters, { tenantId: activeTenant?.id });
  const exportParams = { ...filters, kind: kind === 'all' ? undefined : kind, status: status === 'all' ? undefined : status };
  const creatable = Object.entries(KINDS).filter(([, meta]) => can(meta.permission));

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="warehouse-documents">
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <p style={{ margin: 0, color: 'var(--text-secondary)', maxWidth: 620 }}>
          Qoralama omborga ta’sir qilmaydi. “Yakunlash” bosilganda barcha qatorlar bitta amalda yoziladi.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {showSupplier && <Link to="/suppliers" className="btn btn-secondary"><Truck size={16} /> Ta’minotchilar</Link>}
          {creatable.map(([value, meta]) => (
            <button key={value} type="button" className={value === 'intake' ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => navigate(documentPath(value))}>
              <FilePlus2 size={16} /> {meta.newLabel}
            </button>
          ))}
        </div>
      </div>

      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <div role="tablist" aria-label="Hujjat turi" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {KIND_TABS.map(tab => (
            <button key={tab.value} type="button" role="tab" aria-selected={kind === tab.value}
              className={kind === tab.value ? 'btn btn-primary' : 'btn btn-secondary'}
              style={{ padding: '6px 12px' }}
              onClick={() => setKind(tab.value)}>
              {tab.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <div style={{ position: 'relative' }}>
            <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search}
              placeholder="Raqam, faktura, izoh yoki ta’minotchi" aria-label="Hujjat qidirish"
              onChange={event => setSearch(event.target.value)} />
          </div>
          <CustomSelect value={status} onChange={value => setStatus(String(value))} options={STATUS_OPTIONS} fullWidth />
          {showSupplier && <CustomSelect value={payment} onChange={value => setPayment(String(value))} options={PAYMENT_FILTERS} fullWidth />}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
          <DateRangeFilter value={range} preset={days.preset} onChange={chooseRange} allowAll label="Sana" />
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Topildi: <strong style={{ color: 'var(--text-primary)' }}>{list.loading ? '…' : list.total}</strong> ta hujjat
            </span>
            <ExcelExportButton endpoint="/inventory/documents/export/" params={exportParams} disabled={list.loading}
              filename={rangeFileName('ilbi-ombor-hujjatlari', range.dateFrom, range.dateTo)} label="Excel: hujjatlar"
              title="Joriy filtrlarga mos hujjatlar: turi, holati, ta’minotchi, summa, to‘langan va qolgan qarz bilan" />
          </div>
        </div>
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        {list.error && <div role="alert" style={{ padding: 16 }}>{list.error.message}</div>}
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Raqam</th>
                <th>Turi</th>
                <th>Holat</th>
                {showSupplier && <th>Ta’minotchi</th>}
                <th>Faktura</th>
                <th>Qatorlar</th>
                {showCost && <th>Summa</th>}
                {showSupplier && <th>Nasiya / naqd</th>}
                <th>Tuzdi</th>
                <th>Sana</th>
              </tr>
            </thead>
            <tbody>
              {list.loading && !list.items.length && (
                <tr><td colSpan={10} style={{ textAlign: 'center', padding: 28 }}><IlbiLoader size={40} inline /></td></tr>
              )}
              {!list.loading && !list.items.length && !list.error && (
                <tr><td colSpan={10} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                  Hujjat topilmadi. Yangi kirim yoki boshqa hujjat yarating.
                </td></tr>
              )}
              {list.items.map(row => {
                const statusMeta = STATUSES[row.status] || STATUSES.draft;
                const badge = paymentBadge(row);
                return (
                  <tr key={row.id} style={{ cursor: 'pointer' }} tabIndex={0}
                    onClick={() => navigate(documentPath(row.kind, row.id))}
                    onKeyDown={event => { if (event.key === 'Enter') navigate(documentPath(row.kind, row.id)); }}>
                    <td><strong>{row.display_number}</strong></td>
                    <td>{row.kind_label}</td>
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
                      <td data-testid="document-payment-status">
                        {badge ? (
                          <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', color: badge.color, background: badge.background }}>
                            {badge.label}
                          </span>
                        ) : '—'}
                      </td>
                    )}
                    <td>{row.created_by_name}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(row.completed_at || row.created_at)}</td>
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

export default function WarehouseDocuments() {
  const { documentId, kind } = useParams();
  // A stocktake is counted on its own page.
  if (kind && KINDS[kind]?.path) return <Navigate to={documentPath(kind)} replace />;
  if (documentId || kind) {
    // One editor instance survives the switch from /new/:kind to /:id after the first save.
    return <DocumentEditor key="editor" documentId={documentId ? Number(documentId) : null} newKind={kind} />;
  }
  return <DocumentList />;
}
