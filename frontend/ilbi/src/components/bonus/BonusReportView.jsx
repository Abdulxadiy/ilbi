import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { salesApi } from '../../api/client';
import IlbiLoader from '../common/IlbiLoader';
import DateRangeFilter from '../common/DateRangeFilter';
import ExcelExportButton from '../common/ExcelExportButton';
import Modal from '../common/Modal';
import { useTenant } from '../../context/TenantContext';
import { useToast } from '../../context/ToastContext';
import { useDebouncedValue } from '../../hooks/usePaginatedList';
import { formatDateTime, formatNumber } from '../../utils/displayFormat';

const EMPTY_TOTALS = { customers: 0, balance: '0', period_earned: '0', period_spent: '0' };

function Figure({ label, value }) {
  return (
    <div className="bonus-figure">
      <dt>{label}</dt>
      <dd>{formatNumber(Number(value) || 0)}</dd>
    </div>
  );
}

/** One customer's card: the figures, the ledger and a correction by hand. */
function BonusCard({ card, onClose, onCorrect }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const { row, entries, error } = card;
  return (
    <Modal isOpen onClose={onClose} title={`${row.name} — bonus kartasi`} maxWidth={680}>
      <div style={{ display: 'grid', gap: 14 }} data-testid="bonus-card">
        <dl className="bonus-figures">
          <Figure label="Qoldiq" value={row.balance} />
          <Figure label="Jami yig‘ildi" value={row.earned} />
          <Figure label="Jami ishlatildi" value={row.spent} />
        </dl>
        {error && <div role="alert" className="bonus-problem">{error}</div>}
        <div className="table-responsive" style={{ maxHeight: 280, overflow: 'auto' }}>
          <table className="data-table" data-testid="bonus-entries">
            <thead>
              <tr><th>Vaqt</th><th>Amal</th><th>Chek</th><th>Summa</th><th>Qoldiq</th></tr>
            </thead>
            <tbody>
              {entries === null && (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 20 }}><IlbiLoader size={30} inline /></td></tr>
              )}
              {entries?.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>Hali yozuv yo‘q.</td></tr>
              )}
              {(entries || []).map(entry => (
                <tr key={entry.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(entry.created_at)}</td>
                  <td>
                    {entry.kind_display}
                    {entry.note && <div className="bonus-meta" title={entry.note}>{entry.note}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{entry.receipt_number || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap', fontWeight: 700, color: Number(entry.amount) < 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)' }}>
                    {Number(entry.amount) > 0 ? '+' : '−'}{formatNumber(Math.abs(Number(entry.amount) || 0))}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatNumber(Number(entry.balance_after) || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bonus-correct">
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>Qo‘lda tuzatish</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 6 }}>
            <input className="input-field" style={{ maxWidth: 150 }} inputMode="decimal" aria-label="Tuzatish summasi"
              placeholder="+5000 yoki -5000" value={amount} onChange={event => setAmount(event.target.value)} />
            <input className="input-field" style={{ flex: '1 1 200px', minWidth: 0 }} maxLength={200} aria-label="Tuzatish sababi"
              placeholder="Sababi (majburiy)" value={note} onChange={event => setNote(event.target.value)} />
            <button type="button" className="btn btn-primary" data-testid="bonus-correct-save"
              disabled={!String(amount).trim() || !note.trim()}
              onClick={() => onCorrect(row, String(amount).trim().replace(/^\+/, ''), note.trim())}>
              Saqlash
            </button>
          </div>
          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
            Tuzatish audit jurnaliga yoziladi. Qoldiqdan ko‘p ball ayirib bo‘lmaydi.
          </p>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Every customer with points (F-10): what they earned and used in the period, and what
 * their card holds now. The owner can take the same rows in Excel. A card opens the
 * customer's own ledger, where the owner's manager may also correct the balance by hand.
 */
export default function BonusReportView() {
  const { activeTenant } = useTenant();
  const toast = useToast();
  const tenantId = activeTenant?.id ?? null;
  const [range, setRange] = useState({ dateFrom: '', dateTo: '', preset: 'all' });
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText.trim(), 300);
  const [state, setState] = useState({ key: null, rows: [], totals: EMPTY_TOTALS, error: null });
  const [reloads, setReloads] = useState(0);
  const [card, setCard] = useState(null);
  const params = useMemo(
    () => ({ q: search, dan: range.dateFrom || '', gacha: range.dateTo || '' }),
    [search, range.dateFrom, range.dateTo],
  );
  const key = `${tenantId}|${params.q}|${params.dan}|${params.gacha}|${reloads}`;
  const loading = state.key !== key;

  useEffect(() => {
    const controller = new AbortController();
    salesApi.getBonusReport(params, { signal: controller.signal })
      .then(answer => {
        if (controller.signal.aborted) return;
        setState({
          key,
          rows: Array.isArray(answer?.rows) ? answer.rows : [],
          totals: answer?.totals || EMPTY_TOTALS,
          error: null,
        });
      })
      .catch(error => { if (!controller.signal.aborted) setState({ key, rows: [], totals: EMPTY_TOTALS, error }); });
    return () => controller.abort();
  }, [key, params]);

  const openCard = useCallback(async row => {
    setCard({ row, entries: null, error: null });
    try {
      const answer = await salesApi.getBonusCustomer(row.counterparty);
      setCard({ row, entries: Array.isArray(answer?.entries) ? answer.entries : [], error: null });
    } catch (error) {
      setCard({ row, entries: [], error: error.data?.detail || error.message || 'Mijoz kartasini ochib bo‘lmadi.' });
    }
  }, []);

  const correct = useCallback(async (row, amount, note) => {
    try {
      await salesApi.correctBonus(row.counterparty, { amount: String(amount), note });
      toast.success('Bonus qoldig‘i tuzatildi');
      setCard(null);
      setReloads(count => count + 1);
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Tuzatishni saqlab bo‘lmadi.');
    }
  }, [toast]);

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="bonus-report">
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <DateRangeFilter value={range} preset={range.preset} allowAll label="Davr"
          onChange={(picked, { preset }) => setRange({ dateFrom: picked.dateFrom, dateTo: picked.dateTo, preset })} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ position: 'relative', flex: '1 1 240px', minWidth: 0 }}>
            <Search size={15} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" type="search" value={searchText} maxLength={100} aria-label="Mijozdan qidirish"
              placeholder="Mijoz nomi yoki telefoni" style={{ paddingLeft: 34, width: '100%' }}
              onChange={event => setSearchText(event.target.value)} />
          </span>
          <ExcelExportButton endpoint="/sales/bonus/report/export/" params={params} filename="ilbi-bonus-hisoboti.xlsx"
            title="Joriy filtrlarga mos mijozlarni Excelga yuklash" />
        </div>
        <dl className="bonus-figures">
          <Figure label="Mijozlar" value={state.totals.customers} />
          <Figure label="Umumiy qoldiq" value={state.totals.balance} />
          <Figure label="Davrda yig‘ildi" value={state.totals.period_earned} />
          <Figure label="Davrda ishlatildi" value={state.totals.period_spent} />
        </dl>
      </div>

      {state.error && (
        <div className="glass-card" role="alert" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{state.error.message}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setReloads(count => count + 1)}>
            <RefreshCw size={16} aria-hidden="true" /> Qayta urinish
          </button>
        </div>
      )}

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="data-table" data-testid="bonus-customers" aria-busy={loading}>
            <thead>
              <tr>
                <th>Mijoz</th>
                <th>Telefon</th>
                <th>Davrda yig‘ildi</th>
                <th>Davrda ishlatildi</th>
                <th>Qoldiq</th>
                <th>Oxirgi o‘zgarish</th>
              </tr>
            </thead>
            <tbody>
              {loading && !state.rows.length && (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 28 }}><IlbiLoader size={36} inline /></td></tr>
              )}
              {!loading && !state.rows.length && !state.error && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                    Bu filtrlarga mos mijoz yo‘q. Ball qoidasi yoqilgan bo‘lsa, birinchi chekdan keyin ro‘yxat to‘ladi.
                  </td>
                </tr>
              )}
              {state.rows.map(row => (
                <tr key={row.counterparty} data-testid={`bonus-customer-${row.counterparty}`}>
                  <td>
                    <button type="button" className="bonus-link" onClick={() => openCard(row)}>{row.name}</button>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{row.phone_number}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatNumber(Number(row.period_earned) || 0)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatNumber(Number(row.period_spent) || 0)}</td>
                  <td style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{formatNumber(Number(row.balance) || 0)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(row.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {card && <BonusCard card={card} onClose={() => setCard(null)} onCorrect={correct} />}
    </div>
  );
}
