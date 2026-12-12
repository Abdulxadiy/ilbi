import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Search, Upload, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { salesApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { usePermission } from '../components/inventory/documents/usePermission';
import { useOwnerRights } from '../hooks/useOwnerRights';
import usePersistedState from '../hooks/usePersistedState';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import CustomSelect from '../components/common/CustomSelect';
import DateRangeFilter from '../components/common/DateRangeFilter';
import ExcelExportButton from '../components/common/ExcelExportButton';
import IlbiLoader from '../components/common/IlbiLoader';
import Modal from '../components/common/Modal';
import Pagination from '../components/common/Pagination';
import { rangeFileName, rangeOfChoice } from '../utils/dateRange.js';
import { formatDateTime, formatMoney, formatNumber, shopDayKey } from '../utils/displayFormat';

// The archive is old history, so it opens on all days; the choice is remembered per shop.
const DEFAULT_FILTERS = { datePreset: 'all', startDate: '', endDate: '', currency: 'all', returned: 'all' };
const CURRENCY_OPTIONS = [
  { value: 'all', label: 'Barcha valyutalar' },
  { value: 'UZS', label: 'UZS' },
  { value: 'USD', label: 'USD' },
];
const RETURNED_OPTIONS = [
  { value: 'all', label: 'Barcha cheklar' },
  { value: 'returned', label: 'Qaytarilganlari bor' },
];
const PAYMENT_LABELS = { cash: 'Naqd', card: 'Karta', debt: 'Nasiya', transfer: 'O‘tkazma', other: 'Boshqa' };
// One request carries at most this many receipts; the server takes 1000.
const IMPORT_CHUNK = 1000;

const chosen = value => (value && value !== 'all' ? value : undefined);
const th = { padding: '12px 12px', whiteSpace: 'nowrap' };
const td = { padding: '10px 12px' };

function Kpi({ title, value, note, tone = 'var(--text-primary)', testId }) {
  return (
    <div className="glass-card" data-testid={testId} style={{ padding: '14px 18px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{title}</div>
      <div style={{ fontSize: 19, fontWeight: 800, color: tone, marginTop: 4 }}>{value}</div>
      {note && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{note}</div>}
    </div>
  );
}

/** The receipts read from a file: a list, or `{ receipts: [...] }`. */
function receiptsOfFile(text) {
  const data = JSON.parse(text);
  const receipts = Array.isArray(data) ? data : data?.receipts;
  if (!Array.isArray(receipts) || receipts.length === 0) throw new Error('Faylda cheklar ro‘yxati topilmadi.');
  return receipts;
}

function ReceiptDetail({ saleId, onClose }) {
  const toast = useToast();
  const [state, setState] = useState({ id: null, sale: null });
  useEffect(() => {
    if (!saleId) return undefined;
    const controller = new AbortController();
    salesApi.getLegacySale(saleId, { signal: controller.signal })
      .then(sale => setState({ id: saleId, sale }))
      .catch(error => { if (!controller.signal.aborted) { toast.error(error.message); onClose(); } });
    return () => controller.abort();
  }, [saleId, toast, onClose]);
  const sale = state.id === saleId ? state.sale : null;

  return (
    <Modal isOpen={Boolean(saleId)} onClose={onClose} maxWidth={820}
      title={sale ? `Chek ${sale.number || sale.source_id} · ${formatDateTime(sale.sold_at)}` : 'Chek'}>
      {!sale ? <IlbiLoader label="Chek ochilmoqda..." /> : (
        <div style={{ display: 'grid', gap: 14 }} data-testid="legacy-sale-detail">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', fontSize: 13, color: 'var(--text-secondary)' }}>
            <span>Kassir: <strong>{sale.cashier || '—'}</strong></span>
            <span>Mijoz: <strong>{sale.customer || '—'}</strong></span>
            {sale.cashbox && <span>Kassa: <strong>{sale.cashbox}</strong></span>}
            {sale.shift && <span>Smena: <strong>{sale.shift}</strong></span>}
          </div>
          <div className="table-responsive">
            <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', textAlign: 'left' }}>
                  <th style={th}>Tovar</th><th style={th}>Shtrix kod</th>
                  <th style={{ ...th, textAlign: 'right' }}>Miqdor</th><th style={{ ...th, textAlign: 'right' }}>Narx</th>
                  <th style={{ ...th, textAlign: 'right' }}>Chegirma</th><th style={{ ...th, textAlign: 'right' }}>Jami</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item, index) => (
                  <tr key={index} data-testid="legacy-sale-line" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={td}>
                      <div style={{ fontWeight: 600 }}>{item.name}</div>
                      {Number(item.returned_quantity) > 0 && (
                        <div style={{ fontSize: 12, color: 'var(--accent-rose)' }}>Qaytarilgan: {formatNumber(item.returned_quantity, 3)} {item.unit}</div>
                      )}
                    </td>
                    <td style={{ ...td, color: 'var(--text-muted)' }}>{item.barcode || '—'}</td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{formatNumber(item.quantity, 3)} {item.unit}</td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{formatMoney(item.price, item.currency || sale.currency)}</td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{Number(item.discount) ? formatMoney(item.discount, item.currency || sale.currency) : '—'}</td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700 }}>{formatMoney(item.total, item.currency || sale.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
            <div style={{ display: 'grid', gap: 4 }}>
              {sale.payments.length === 0 ? <span style={{ color: 'var(--text-muted)' }}>To‘lovlar yozilmagan</span>
                : sale.payments.map((payment, index) => (
                  <span key={index}>
                    {PAYMENT_LABELS[payment.type] || payment.type}: <strong>{formatMoney(payment.amount_in, sale.currency)}</strong>
                    {Number(payment.amount_out) > 0 && <> · qaytim {formatMoney(payment.amount_out, sale.currency)}</>}
                    {payment.purpose && <span style={{ color: 'var(--text-muted)' }}> ({payment.purpose})</span>}
                  </span>
                ))}
            </div>
            <div style={{ textAlign: 'right', display: 'grid', gap: 4 }}>
              {Number(sale.discount) > 0 && <span>Chegirma: {formatMoney(sale.discount, sale.currency)}</span>}
              {Number(sale.returned_amount) > 0 && <span style={{ color: 'var(--accent-rose)' }}>Qaytarilgan: {formatMoney(sale.returned_amount, sale.currency)}</span>}
              <span style={{ fontSize: 16, fontWeight: 800 }}>Jami: {formatMoney(sale.total, sale.currency)}</span>
            </div>
          </div>
          {sale.note && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Izoh: {sale.note}</div>}
        </div>
      )}
    </Modal>
  );
}

/**
 * "Eski savdolar": receipts brought over from the shop's previous program. Read-only: they
 * do not touch stock, cash or debts, and only the owner (or deputy) can load a file of them.
 */
export default function LegacySales() {
  const can = usePermission();
  const { actsAsOwner } = useOwnerRights();
  const { activeTenant } = useTenant();
  const toast = useToast();
  const fileInput = useRef(null);
  const [filters, setFilters] = usePersistedState(`ilbi_legacy_sales_v1:${activeTenant?.id || 'pending'}`, DEFAULT_FILTERS);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const closeDetail = useCallback(() => setOpenId(null), []);
  const [importing, setImporting] = useState(null);
  const settledSearch = useDebouncedValue(search.trim());
  // A customer's card opens the archive on that customer's receipts (?customer=name).
  const [searchParams, setSearchParams] = useSearchParams();
  const customer = (searchParams.get('customer') || '').trim().slice(0, 150);
  const clearCustomer = () => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    next.delete('customer');
    return next;
  }, { replace: true });
  const allowed = can('sales.view_sale');
  const range = rangeOfChoice(filters.datePreset, filters.startDate, filters.endDate, shopDayKey());
  const chooseRange = (picked, { preset = 'custom' } = {}) => setFilters({
    ...filters,
    datePreset: preset,
    startDate: preset === 'custom' ? picked.dateFrom : '',
    endDate: preset === 'custom' ? picked.dateTo : '',
  });
  const params = {
    search: settledSearch || undefined,
    customer: customer || undefined,
    currency: chosen(filters.currency),
    returned: filters.returned === 'returned' ? 'true' : undefined,
    date_from: range.dateFrom || undefined,
    date_to: range.dateTo || undefined,
  };
  const list = usePaginatedList(salesApi.getLegacySales, params, { tenantId: activeTenant?.id, enabled: allowed });
  const totals = Object.fromEntries((list.summary?.totals || []).map(row => [row.currency, row]));
  const returnsCount = (list.summary?.totals || []).reduce((sum, row) => sum + row.returns_count, 0);

  useEffect(() => { if (list.error) toast.error(list.error.message); }, [list.error, toast]);

  const loadFile = async (file) => {
    if (!file) return;
    let receipts;
    try {
      receipts = receiptsOfFile(await file.text());
    } catch (error) {
      toast.error(error instanceof SyntaxError ? 'Fayl JSON ko‘rinishida emas.' : error.message);
      return;
    }
    let added = 0;
    let skipped = 0;
    try {
      for (let start = 0; start < receipts.length; start += IMPORT_CHUNK) {
        setImporting({ done: start, total: receipts.length });
        const result = await salesApi.importLegacySales(receipts.slice(start, start + IMPORT_CHUNK));
        added += result.added;
        skipped += result.skipped;
      }
      toast.success(`${formatNumber(added)} ta chek qo‘shildi${skipped ? `, ${formatNumber(skipped)} tasi avval yuklangan` : ''}.`);
    } catch (error) {
      const saved = added ? ` Oldingi ${formatNumber(added)} ta chek saqlandi; faylni qayta yuklasangiz ular takrorlanmaydi.` : '';
      toast.error(`${error.data?.detail || error.message}${saved}`);
    } finally {
      setImporting(null);
      list.refresh();
    }
  };

  if (!allowed) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Eski savdolarni ko‘rish uchun savdolar tarixini ko‘rish ruxsati kerak. Do‘kon egasidan so‘rang.
      </div>
    );
  }

  const totalCard = currency => {
    const row = totals[currency];
    return (
      <Kpi testId={`legacy-total-${currency}`} title={`Savdo (${currency})`} tone="var(--accent-emerald)"
        value={list.loading ? '…' : formatMoney(row?.total || 0, currency)}
        note={row ? `${formatNumber(row.count)} ta chek` : 'Bu filtrda chek yo‘q'} />
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="legacy-sales">
      <div className="glass-card" data-search-anchor="legacy-sales-about"
        style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13, color: 'var(--text-secondary)' }}>
        <Archive size={18} style={{ color: 'var(--primary)', flexShrink: 0 }} />
        <span style={{ flex: '1 1 320px' }}>
          Oldingi dasturdan ko‘chirilgan cheklar. Bu yerda faqat ko‘rish mumkin: ular omborga, kassaga va nasiyalarga ta’sir qilmaydi.
          {list.summary?.first && <> Davr: {formatDateTime(list.summary.first)} — {formatDateTime(list.summary.last)}.</>}
        </span>
        {actsAsOwner && (
          <>
            <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Eski cheklar fayli"
              onChange={event => { const [file] = event.target.files; event.target.value = ''; loadFile(file); }} />
            <button type="button" className="btn btn-secondary" disabled={Boolean(importing)} data-search-anchor="legacy-sales-import"
              onClick={() => fileInput.current?.click()} title="Oldingi dasturdan olingan .json faylni yuklash; takroriy cheklar o‘tkazib yuboriladi">
              <Upload size={15} />
              {importing ? `Yuklanmoqda: ${formatNumber(importing.done)} / ${formatNumber(importing.total)}` : 'Fayldan yuklash'}
            </button>
          </>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
        {totalCard('UZS')}
        {totalCard('USD')}
        <Kpi testId="legacy-returns" title="Qaytarishlar" tone={returnsCount ? 'var(--accent-rose)' : 'var(--text-secondary)'}
          value={list.loading ? '…' : (returnsCount
            ? (list.summary?.totals || []).filter(row => row.returns_count).map(row => formatMoney(row.returned, row.currency)).join(' · ')
            : 'Yo‘q')}
          note={`${formatNumber(returnsCount)} ta chekda qaytarish bor`} />
        <Kpi testId="legacy-count" title="Cheklar" value={list.loading ? '…' : `${formatNumber(list.total)} ta`} note="Tanlangan filtrlar bo‘yicha" />
      </div>

      <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 0 }}>
            <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" aria-label="Eski cheklardan qidirish" placeholder="Chek raqami, tovar, shtrix kod, mijoz yoki kassir..."
              value={search} onChange={e => setSearch(e.target.value)} style={{ width: '100%', paddingLeft: 34 }} />
          </div>
          {customer && (
            <button type="button" className="btn btn-secondary" data-testid="legacy-customer-filter" onClick={clearCustomer}
              title="Barcha mijozlarning cheklarini ko‘rsatish" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Mijoz: {customer} <X size={14} aria-hidden="true" />
            </button>
          )}
          <CustomSelect aria-label="Valyuta" value={filters.currency} options={CURRENCY_OPTIONS} size="md"
            onChange={value => setFilters({ ...filters, currency: value })} style={{ minWidth: 160 }} />
          <CustomSelect aria-label="Qaytarish" value={filters.returned} options={RETURNED_OPTIONS} size="md"
            onChange={value => setFilters({ ...filters, returned: value })} style={{ minWidth: 190 }} />
          {actsAsOwner && (
            <ExcelExportButton endpoint="/sales/legacy-sales/export/" params={params} disabled={list.loading || !list.total}
              filename={rangeFileName('ilbi-eski-savdolar', range.dateFrom, range.dateTo)}
              label="Excel: eski savdolar" title="Tanlangan filtrlarga mos cheklarni tovar qatorlari bilan Excelga yuklash" />
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
          <DateRangeFilter value={range} preset={filters.datePreset} onChange={chooseRange} allowAll label="Sana" />
          <div style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
            Topildi: <strong style={{ color: 'var(--text-primary)' }}>{list.loading ? '…' : formatNumber(list.total)}</strong> ta
          </div>
        </div>
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <th style={{ ...th, paddingLeft: 16 }}>Sana va vaqt</th>
                <th style={th}>Chek</th>
                <th style={th}>Kassir</th>
                <th style={th}>Mijoz</th>
                <th style={{ ...th, textAlign: 'right' }}>Tovarlar</th>
                <th style={{ ...th, textAlign: 'right' }}>Chegirma</th>
                <th style={{ ...th, textAlign: 'right', paddingRight: 16 }}>Jami</th>
              </tr>
            </thead>
            <tbody>
              {list.loading && list.items.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 40 }}><IlbiLoader label="Eski cheklar yuklanmoqda..." /></td></tr>
              ) : list.items.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                  {list.summary?.count === 0 && !settledSearch && !range.dateFrom && !range.dateTo && filters.currency === 'all' && filters.returned === 'all'
                    ? 'Eski cheklar hali yuklanmagan'
                    : 'Tanlangan filtrlar bo‘yicha chek topilmadi'}
                </td></tr>
              ) : list.items.map(sale => (
                <tr key={sale.id} data-testid="legacy-sale-row" onClick={() => setOpenId(sale.id)} tabIndex={0}
                  onKeyDown={event => { if (event.key === 'Enter') setOpenId(sale.id); }}
                  style={{ borderBottom: '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                  <td style={{ ...td, paddingLeft: 16, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{formatDateTime(sale.sold_at)}</td>
                  <td style={{ ...td, fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {sale.number || '—'}
                    {Number(sale.returned_amount) > 0 && (
                      <span style={{ marginLeft: 6, padding: '2px 6px', borderRadius: 'var(--radius-xs)', fontSize: 11, background: 'var(--bg-chip)', color: 'var(--accent-rose)' }}>qaytarilgan</span>
                    )}
                  </td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{sale.cashier || '—'}</td>
                  <td style={td}>{sale.customer || '—'}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{formatNumber(sale.items_count)}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>{Number(sale.discount) ? formatMoney(sale.discount, sale.currency) : '—'}</td>
                  <td style={{ ...td, paddingRight: 16, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 800 }}>{formatMoney(sale.total, sale.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />
      <ReceiptDetail saleId={openId} onClose={closeDetail} />
    </div>
  );
}

