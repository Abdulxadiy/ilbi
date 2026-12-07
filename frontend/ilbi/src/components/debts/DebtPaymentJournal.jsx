import { useEffect, useState } from 'react';
import { Building, Search } from 'lucide-react';
import { salesApi } from '../../api/client';
import { useTenant } from '../../context/TenantContext';
import { useToast } from '../../context/ToastContext';
import usePersistedState from '../../hooks/usePersistedState';
import { useDebouncedValue, usePaginatedList } from '../../hooks/usePaginatedList';
import CustomSelect from '../common/CustomSelect';
import DateRangeFilter from '../common/DateRangeFilter';
import ExcelExportButton from '../common/ExcelExportButton';
import IlbiLoader from '../common/IlbiLoader';
import Pagination from '../common/Pagination';
import { rangeFileName, rangeOfChoice } from '../../utils/dateRange.js';
import { formatDateTime, formatMoney, formatNumber, shopDayKey } from '../../utils/displayFormat';

const PAYMENT_KIND_LABELS = { cash: 'Naqd', card: 'Karta', none: 'Hisob tuzatish' };

// Remembered per shop: "Shu oy" stays this month next month too; hand-picked days stay as picked.
const DEFAULT_JOURNAL = { datePreset: 'month', startDate: '', endDate: '', paymentType: 'all', currency: 'all', kind: 'all' };

const TYPE_OPTIONS = [
  { value: 'all', label: 'Barcha to‘lov turlari' },
  { value: 'cash', label: 'Naqd' },
  { value: 'card', label: 'Karta' },
  { value: 'none', label: 'Hisob tuzatish' },
];
const CURRENCY_OPTIONS = [
  { value: 'all', label: 'Barcha valyutalar' },
  { value: 'UZS', label: 'UZS' },
  { value: 'USD', label: 'USD' },
];
const KIND_OPTIONS = [
  { value: 'all', label: 'To‘lov va tuzatishlar' },
  { value: 'payments', label: 'Faqat to‘lovlar' },
  { value: 'corrections', label: 'Faqat tuzatishlar' },
];

const chosen = value => (value && value !== 'all' ? value : undefined);

function Kpi({ title, value, note, tone = 'var(--text-primary)', testId }) {
  return (
    <div className="glass-card" data-testid={testId} style={{ padding: '14px 18px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{title}</div>
      <div style={{ fontSize: 19, fontWeight: 800, color: tone, marginTop: 4 }}>{value}</div>
      {note && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{note}</div>}
    </div>
  );
}

/**
 * Nasiya daftari: every customer's debt payments and corrections, newest first, for any days
 * picked on the calendar. The Excel file is made from exactly these filters.
 */
export default function DebtPaymentJournal({ onOpenCustomer }) {
  const { activeTenant } = useTenant();
  const toast = useToast();
  const [filters, setFilters] = usePersistedState(`ilbi_debt_journal_v1:${activeTenant?.id || 'pending'}`, DEFAULT_JOURNAL);
  const [search, setSearch] = useState('');
  const settledSearch = useDebouncedValue(search.trim());
  const range = rangeOfChoice(filters.datePreset, filters.startDate, filters.endDate, shopDayKey());
  const chooseRange = (picked, { preset = 'custom' } = {}) => setFilters({
    ...filters,
    datePreset: preset,
    startDate: preset === 'custom' ? picked.dateFrom : '',
    endDate: preset === 'custom' ? picked.dateTo : '',
  });
  const params = {
    search: settledSearch || undefined,
    payment_type: chosen(filters.paymentType),
    currency: chosen(filters.currency),
    kind: chosen(filters.kind),
    date_from: range.dateFrom || undefined,
    date_to: range.dateTo || undefined,
  };
  const list = usePaginatedList(salesApi.getDebtPaymentJournal, params, { tenantId: activeTenant?.id });
  const totals = Object.fromEntries((list.summary?.totals || []).map(row => [row.currency, row]));
  const corrections = (list.summary?.totals || []).filter(row => row.corrections_count > 0);
  const correctionsCount = corrections.reduce((sum, row) => sum + row.corrections_count, 0);

  useEffect(() => { if (list.error) toast.error(list.error.message); }, [list.error, toast]);

  const paidCard = (currency) => {
    const row = totals[currency];
    return (
      <Kpi testId={`journal-paid-${currency}`} title={`Qabul qilingan (${currency})`} tone="var(--accent-emerald)"
        value={list.loading ? '…' : formatMoney(row?.paid || 0, currency)}
        note={row ? `Naqd ${formatMoney(row.cash, currency)} · Karta ${formatMoney(row.card, currency)}` : 'Bu davrda to‘lov yo‘q'} />
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="debt-journal">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
        {paidCard('UZS')}
        {paidCard('USD')}
        <Kpi testId="journal-corrections" title="Tuzatishlar" tone={correctionsCount ? 'var(--accent-amber)' : 'var(--text-secondary)'}
          value={list.loading ? '…' : (correctionsCount
            ? corrections.map(row => formatMoney(row.corrections, row.currency)).join(' · ')
            : 'Yo‘q')}
          note={`${correctionsCount} ta tuzatish yoki haq qaytarish`} />
        <Kpi testId="journal-count" title="Yozuvlar" value={list.loading ? '…' : `${list.total} ta`}
          note="Tanlangan filtrlar bo‘yicha" />
      </div>

      <div className="glass-card" data-testid="debt-journal-filters" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 0 }}>
            <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" aria-label="To‘lovlardan qidirish" placeholder="Mijoz nomi, telefoni yoki izoh..."
              value={search} onChange={e => setSearch(e.target.value)} style={{ width: '100%', paddingLeft: 34 }} />
          </div>
          <CustomSelect aria-label="To‘lov turi" value={filters.paymentType} options={TYPE_OPTIONS} size="md"
            onChange={value => setFilters({ ...filters, paymentType: value })} style={{ minWidth: 190 }} />
          <CustomSelect aria-label="Valyuta" value={filters.currency} options={CURRENCY_OPTIONS} size="md"
            onChange={value => setFilters({ ...filters, currency: value })} style={{ minWidth: 160 }} />
          <CustomSelect aria-label="Yozuv turi" value={filters.kind} options={KIND_OPTIONS} size="md"
            onChange={value => setFilters({ ...filters, kind: value })} style={{ minWidth: 190 }} />
          <ExcelExportButton endpoint="/sales/debt-payments/export/" params={params} disabled={list.loading}
            filename={rangeFileName('ilbi-qarz-tolovlari', range.dateFrom, range.dateTo)}
            label="Excel: qarz to‘lovlari" title="Tanlangan sana va filtrlarga mos barcha to‘lovlarni Excelga yuklash" />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
          <DateRangeFilter value={range} preset={filters.datePreset} onChange={chooseRange} allowAll label="Sana" />
          <div style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
            Topildi: <strong style={{ color: 'var(--text-primary)' }}>{list.loading ? '…' : list.total}</strong> ta
          </div>
        </div>
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table style={{ width: '100%', minWidth: 900, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <th style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>Sana va vaqt</th>
                <th style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>Mijoz / hamkor</th>
                <th style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>Yozuv</th>
                <th style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>To‘lov turi</th>
                <th style={{ padding: '12px 12px', whiteSpace: 'nowrap', textAlign: 'right' }}>Summa</th>
                <th style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>Qabul qilgan do‘kon</th>
                <th style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>Qabul qildi</th>
                <th style={{ padding: '12px 16px' }}>Izoh</th>
              </tr>
            </thead>
            <tbody>
              {list.loading && list.items.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: 40 }}><IlbiLoader label="To‘lovlar yuklanmoqda..." /></td></tr>
              ) : list.items.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Tanlangan sana va filtrlar bo‘yicha to‘lov topilmadi
                </td></tr>
              ) : list.items.map(payment => {
                const amount = Number(payment.amount);
                return (
                  <tr key={payment.id} data-testid="journal-row" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '10px 16px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{formatDateTime(payment.paid_at)}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <button type="button" onClick={() => onOpenCustomer?.(payment.counterparty)}
                        title="Mijozning to‘lovlar tarixini ochish"
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--text-primary)', fontWeight: 700, textAlign: 'left', whiteSpace: 'nowrap' }}>
                        {payment.counterparty_name}
                      </button>
                      {payment.counterparty_phone && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{payment.counterparty_phone}</div>}
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                      <span style={{
                        padding: '3px 8px', borderRadius: 'var(--radius-xs)', fontSize: 11.5, fontWeight: 700,
                        background: payment.is_correction ? 'var(--bg-chip)' : 'var(--bg-input)',
                        color: payment.is_correction ? 'var(--accent-amber)' : 'var(--accent-emerald)',
                      }}>{payment.is_correction ? 'Tuzatish' : 'To‘lov'}</span>
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                      {PAYMENT_KIND_LABELS[payment.payment_type] || payment.payment_type}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 800, color: amount < 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)' }}>
                        {amount > 0 ? '+' : ''}{formatMoney(payment.amount, payment.currency)}
                      </div>
                      {payment.converted_amount_uzs && (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {formatNumber(payment.converted_amount_uzs)} UZS so‘m qarziga (kurs {formatNumber(payment.exchange_rate)})
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Building size={12} style={{ color: 'var(--primary)' }} />{payment.branch_name || '—'}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontWeight: 600 }}>{payment.recorded_by_name || '—'}</td>
                    <td style={{ padding: '10px 16px', color: 'var(--text-muted)', maxWidth: 280 }}>{payment.note || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />
    </div>
  );
}
