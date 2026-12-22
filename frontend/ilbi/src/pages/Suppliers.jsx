import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, FileSpreadsheet, History, Pencil, Plus, RotateCcw, ScrollText, Search, Wallet } from 'lucide-react';
import { suppliersApi } from '../api/client';
import { useConfirm } from '../context/ConfirmContext';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { useOwnerRights } from '../hooks/useOwnerRights';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import usePersistedState from '../hooks/usePersistedState';
import CustomSelect from '../components/common/CustomSelect';
import DateRangeFilter from '../components/common/DateRangeFilter';
import ExcelExportButton from '../components/common/ExcelExportButton';
import IlbiLoader from '../components/common/IlbiLoader';
import Modal from '../components/common/Modal';
import Pagination from '../components/common/Pagination';
import { usePermission } from '../components/inventory/documents/usePermission';
import SupplierPaymentModal from '../components/inventory/suppliers/SupplierPaymentModal';
import SupplierStatementModal from '../components/inventory/suppliers/SupplierStatementModal';
import { BALANCE_FILTERS, CURRENCIES, amountInput, amountsText, balanceEntries, moneyOf } from '../components/inventory/suppliers/supplierMoney';
import '../components/inventory/suppliers/supplierTerms.css';
import { rangeFileName, rangeOfChoice } from '../utils/dateRange.js';
import { shopDayKey } from '../utils/displayFormat.js';

const EMPTY = { name: '', phone_number: '', director_phone: '', accountant_phone: '', tax_id: '', legal_name: '', legal_address: '', note: '' };
const FIELDS = [
  ['name', 'Nomi *', { required: true, maxLength: 255 }],
  ['phone_number', 'Telefon', { inputMode: 'tel', maxLength: 32 }],
  ['director_phone', 'Direktor telefoni', { inputMode: 'tel', maxLength: 32 }],
  ['accountant_phone', 'Buxgalter telefoni', { inputMode: 'tel', maxLength: 32 }],
  ['tax_id', 'STIR yoki JSHSHIR', { inputMode: 'numeric', maxLength: 14 }],
  ['legal_name', 'Yuridik nomi', { maxLength: 255 }],
  ['legal_address', 'Yuridik manzili', { maxLength: 500 }],
];

const NO_OPENING = { side: 'none', amount: '', currency: 'UZS' };

function SupplierFormFields({ supplier, canOpen, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => Object.fromEntries(Object.keys(EMPTY).map(key => [key, supplier[key] || ''])));
  // A new card may start with what was owed before ILBI (the owner only, like every correction).
  const [opening, setOpening] = useState(NO_OPENING);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const openingUsed = canOpen && !supplier?.id && opening.side !== 'none';
  const submit = async event => {
    event.preventDefault();
    if (openingUsed && !(Number(opening.amount) > 0)) { setErrors({ opening: 'Summani kiriting.' }); return; }
    setBusy(true);
    try {
      const saved = supplier?.id ? await suppliersApi.update(supplier.id, form) : await suppliersApi.create(form);
      if (openingUsed) {
        const signed = (opening.side === 'owed' ? 1 : -1) * Number(opening.amount);
        try {
          await suppliersApi.correct(saved.id, {
            kind: 'opening', amount: signed.toFixed(2), currency: opening.currency, occurred_on: null,
            note: 'Karta ochilgandagi hisob', idempotency_key: crypto.randomUUID(),
          });
        } catch (error) {
          toast.error(`Karta qo‘shildi, lekin boshlang‘ich hisob yozilmadi: ${error.message} Uni «Hisob-kitob» oynasidagi «Eski qarz / tuzatish» bilan yozing.`);
          onSaved(saved);
          return;
        }
      }
      toast.success(supplier?.id ? 'Ta’minotchi kartasi yangilandi.' : 'Ta’minotchi qo‘shildi.');
      onSaved(saved);
    } catch (error) {
      setErrors(error.data && typeof error.data === 'object' ? error.data : {});
      toast.error(error.message);
    } finally { setBusy(false); }
  };
  return (
      <form onSubmit={submit} style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        {FIELDS.map(([name, label, props]) => (
          <label key={name} style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
            <input className="input-field" value={form[name]} onChange={event => setForm(value => ({ ...value, [name]: event.target.value }))} {...props} />
            {errors[name] && <small className="field-error" role="alert">{String(errors[name])}</small>}
          </label>
        ))}
        {canOpen && !supplier?.id && (
          <fieldset data-testid="supplier-opening" style={{ gridColumn: '1 / -1', margin: 0, padding: 0, border: 0, display: 'grid', gap: 6 }}>
            <legend style={{ fontSize: 13, fontWeight: 600, padding: 0, marginBottom: 4 }}>Hozirgi hisob (ILBIdan oldingi)</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <select className="input-field" style={{ flex: '1 1 180px' }} value={opening.side} aria-label="Hozirgi hisob"
                onChange={event => setOpening(value => ({ ...value, side: event.target.value }))}>
                <option value="none">Hisob toza</option>
                <option value="owed">Qarzimiz bor</option>
                <option value="advance">Haqqimiz bor</option>
              </select>
              {opening.side !== 'none' && (
                <>
                  <input className="input-field" style={{ flex: '1 1 140px' }} inputMode="decimal" value={opening.amount} placeholder="Summa" aria-label="Hozirgi hisob summasi"
                    onChange={event => { const next = amountInput(event.target.value); if (next !== null) setOpening(value => ({ ...value, amount: next })); }} />
                  <select className="input-field" style={{ flex: '0 0 90px' }} value={opening.currency} aria-label="Hozirgi hisob valyutasi"
                    onChange={event => setOpening(value => ({ ...value, currency: event.target.value }))}>
                    {CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}
                  </select>
                </>
              )}
            </div>
            {errors.opening && <small className="field-error" role="alert">{errors.opening}</small>}
          </fieldset>
        )}
        <label style={{ display: 'grid', gap: 4, gridColumn: '1 / -1' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Izoh</span>
          <textarea className="input-field" rows={3} maxLength={2000} value={form.note} onChange={event => setForm(value => ({ ...value, note: event.target.value }))} />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, gridColumn: '1 / -1' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !form.name.trim()}>Saqlash</button>
        </div>
      </form>
  );
}

function SupplierForm({ supplier, canOpen, onClose, onSaved }) {
  return (
    <Modal isOpen={Boolean(supplier)} onClose={onClose} title={supplier?.id ? 'Ta’minotchini tahrirlash' : 'Yangi ta’minotchi'} maxWidth={620}>
      {supplier && <SupplierFormFields key={supplier.id || 'new'} supplier={supplier} canOpen={canOpen} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function BalanceCell({ balances }) {
  const entries = balanceEntries(balances);
  if (!entries.length) return <span style={{ color: 'var(--text-muted)' }}>Hisob toza</span>;
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      {entries.map(entry => (
        <span key={entry.currency} style={{ whiteSpace: 'nowrap', fontWeight: 700, color: entry.owed ? 'var(--accent-rose)' : 'var(--accent-emerald)' }}>
          {moneyOf(Math.abs(entry.amount), entry.currency)}
          <small style={{ fontWeight: 500 }}> {entry.owed ? 'qarzimiz' : 'haqqimiz'}</small>
        </span>
      ))}
    </div>
  );
}

const ACTIVE_LABELS = { true: 'Faol', false: 'Arxivlangan', all: 'Hammasi' };
const ALL_DAYS = { datePreset: 'all', startDate: '', endDate: '' };

/**
 * The owner's Excel of all suppliers in the list's filters: for the days picked here, each
 * supplier's balance at the start, what raised and lowered it, and the balance at the end.
 */
function BalancesExportModal({ open, onClose, filters, balanceLabel, tenantId }) {
  const [choice, setChoice] = usePersistedState(`ilbi_supplier_export_v1:${tenantId || 'pending'}`, ALL_DAYS);
  const days = rangeOfChoice(choice.datePreset, choice.startDate, choice.endDate, shopDayKey());
  const choose = (picked, { preset = 'custom' } = {}) => setChoice({
    datePreset: preset,
    startDate: preset === 'custom' ? picked.dateFrom : '',
    endDate: preset === 'custom' ? picked.dateTo : '',
  });
  const scope = [ACTIVE_LABELS[filters.active] || 'Faol', balanceLabel, filters.search ? `“${filters.search}”` : '']
    .filter(Boolean).join(' · ');
  return (
    <Modal isOpen={open} onClose={onClose} title="Ta’minotchilar hisob-kitobi: Excel" maxWidth={760}>
      <div style={{ display: 'grid', gap: 14 }} data-testid="supplier-balances-export">
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13.5, lineHeight: 1.5 }}>
          Faylga sahifadagi filtrlarga mos ta’minotchilar tushadi. Tanlangan davr uchun har biriga davr boshidagi
          qoldiq, qarz oshgani, kamaygani va davr oxiridagi qoldiq yoziladi; muddati o‘tgan qarz bugungi holat bo‘yicha.
        </p>
        <div style={{ fontSize: 13 }}>Ro‘yxat filtrlari: <strong>{scope}</strong></div>
        <DateRangeFilter value={days} preset={choice.datePreset} onChange={choose} allowAll label="Davr" />
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <ExcelExportButton endpoint="/inventory/supplier-directory/export/"
            params={{ ...filters, date_from: days.dateFrom || undefined, date_to: days.dateTo || undefined }}
            filename={rangeFileName('ilbi-taminotchilar-hisob-kitobi', days.dateFrom, days.dateTo)}
            label="Excelga yuklash" title="Tanlangan davr bo‘yicha ta’minotchilar hisob-kitobini Excelga yuklash" />
        </div>
      </div>
    </Modal>
  );
}

/** What we owe, what suppliers owe us, and what is overdue. Pressing one filters the list. */
function SummaryBar({ summary, balance, onPick }) {
  if (!summary) return null;
  const items = [
    ['owed', 'Ta’minotchilarga qarzimiz', summary.owed, `${summary.suppliers_owed} ta ta’minotchi`],
    ['advance', 'Ta’minotchilarda haqqimiz', summary.advance, `${summary.suppliers_advance} ta ta’minotchi`],
    ['overdue', 'Muddati o‘tgan qarzimiz', summary.overdue, `${summary.overdue_documents} ta qabul`],
  ];
  return (
    <div className="supplier-totals" data-testid="supplier-summary">
      {items.map(([value, label, amounts, hint]) => (
        <button key={value} type="button" className="glass-card supplier-total" data-tone={value === 'advance' ? 'advance' : 'owed'}
          aria-pressed={balance === value} title={balance === value ? 'Hamma ta’minotchilarni ko‘rsatish' : 'Faqat shularni ko‘rsatish'}
          onClick={() => onPick(balance === value ? 'all' : value)}>
          <span>{label}</span>
          <strong>{amountsText(amounts) === '—' ? '0' : amountsText(amounts)}</strong>
          <small>{hint}</small>
        </button>
      ))}
    </div>
  );
}

export default function Suppliers() {
  const can = usePermission();
  const toast = useToast();
  const confirm = useConfirm();
  const { activeTenant } = useTenant();
  // The owner, or the owner's deputy (o‘rinbosar) in the open shop.
  const { actsAsOwner: isOwner } = useOwnerRights();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState('true');
  const [exportOpen, setExportOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [historyNames, setHistoryNames] = useState([]);
  // «Qarzimiz», «Haqqimiz» or «Muddati o‘tgan»; a link may open the page with one chosen.
  const [searchParams, setSearchParams] = useSearchParams();
  const asked = searchParams.get('hisob');
  const balance = BALANCE_FILTERS.some(item => item.value === asked) ? asked : 'all';
  const setBalance = value => setSearchParams(value === 'all' ? {} : { hisob: value }, { replace: true });
  const [summary, setSummary] = useState(null);
  const [summaryRevision, setSummaryRevision] = useState(0);
  const [paying, setPaying] = useState(null);
  const [statementFor, setStatementFor] = useState(null);
  const [statementRevision, setStatementRevision] = useState(0);
  const settled = useDebouncedValue(search.trim());
  const canView = can('inventory.view_supplier');
  const canManage = can('inventory.manage_suppliers');
  // Balances are sums of purchase prices, so they follow the cost-price permission.
  const canMoney = canView && can('catalog.view_cost_price');
  const canPay = canMoney && can('inventory.pay_supplier');
  const filters = canMoney && balance !== 'all' ? { search: settled, active, balance } : { search: settled, active };
  const list = usePaginatedList(suppliersApi.list, filters, { tenantId: activeTenant?.id, enabled: canView });

  useEffect(() => {
    if (!canMoney) return undefined;
    const controller = new AbortController();
    suppliersApi.summary({ signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setSummary(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [canMoney, activeTenant?.id, summaryRevision]);

  const refreshList = list.refresh;
  const statementId = statementFor?.id;
  const moneyChanged = useCallback(() => {
    refreshList();
    setSummaryRevision(value => value + 1);
    setStatementRevision(value => value + 1);
    // An open statement keeps the card it was opened with; give it the new balance.
    if (!statementId) return;
    suppliersApi.get(statementId)
      .then(fresh => setStatementFor(open => (open?.id === fresh.id ? fresh : open)))
      .catch(() => {});
  }, [refreshList, statementId]);

  useEffect(() => {
    if (!canManage) return undefined;
    const controller = new AbortController();
    suppliersApi.historyNames({ signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setHistoryNames(data.names || []); })
      .catch(() => {});
    return () => controller.abort();
  }, [canManage, activeTenant?.id]);

  if (!canView) {
    return <div className="glass-card" role="alert" style={{ padding: 24 }}>Ta’minotchilarni ko‘rish uchun ruxsat kerak. Do‘kon egasidan so‘rang.</div>;
  }

  const importHistory = async () => {
    const accepted = await confirm({
      title: 'Kirim tarixidan qo‘shish',
      message: `${historyNames.length} ta nom karta sifatida qo‘shiladi: ${historyNames.slice(0, 6).join(', ')}${historyNames.length > 6 ? '…' : ''}`,
      confirmText: 'Qo‘shish', cancelText: 'Bekor qilish', type: 'info',
    });
    if (!accepted) return;
    try {
      const result = await suppliersApi.importHistory();
      toast.success(`${result.created} ta ta’minotchi qo‘shildi.`);
      setHistoryNames([]);
      list.refresh();
    } catch (error) { toast.error(error.message); }
  };

  const toggleActive = async supplier => {
    const archiving = supplier.is_active;
    if (archiving && !(await confirm({
      title: 'Ta’minotchini arxivlash',
      message: `${supplier.name} arxivlansinmi? Eski hujjatlar saqlanadi, yangi hujjatda tanlanmaydi.`,
      confirmText: 'Arxivlash', cancelText: 'Bekor qilish', type: 'warning',
    }))) return;
    try {
      await suppliersApi.setActive(supplier.id, !archiving);
      toast.success(archiving ? 'Arxivlandi.' : 'Tiklandi.');
      list.refresh();
    } catch (error) { toast.error(error.message); }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }} data-testid="suppliers-page">
      {canMoney && <SummaryBar summary={summary} balance={balance} onPick={setBalance} />}
      {canManage && historyNames.length > 0 && (
        <div className="glass-card" role="status" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Oldingi kirimlarda {historyNames.length} ta ta’minotchi nomi yozilgan, lekin kartasi yo‘q.</span>
          <button type="button" className="btn btn-secondary" onClick={importHistory}><History size={16} /> Kirim tarixidan qo‘shish</button>
        </div>
      )}
      <div className="glass-card" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '2 1 220px' }}>
          <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search}
            placeholder="Nomi, STIR yoki telefon" aria-label="Ta’minotchi qidirish" onChange={event => setSearch(event.target.value)} />
        </div>
        <div style={{ flex: '1 1 150px', minWidth: 0 }}>
          <CustomSelect value={active} onChange={value => setActive(String(value))} fullWidth
            options={[{ value: 'true', label: 'Faol' }, { value: 'false', label: 'Arxivlangan' }, { value: 'all', label: 'Hammasi' }]} />
        </div>
        {canMoney && (
          <div style={{ flex: '1 1 150px', minWidth: 0 }}>
            <CustomSelect value={balance} onChange={value => setBalance(String(value))} fullWidth options={BALANCE_FILTERS} />
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {isOwner && canMoney && (
            <button type="button" className="btn btn-secondary" onClick={() => setExportOpen(true)}>
              <FileSpreadsheet size={16} /> Excel: hisob-kitob
            </button>
          )}
          {canManage && <button type="button" className="btn btn-primary" onClick={() => setEditing({})}><Plus size={16} /> Yangi ta’minotchi</button>}
        </div>
      </div>
      {isOwner && canMoney && (
        <BalancesExportModal open={exportOpen} onClose={() => setExportOpen(false)} filters={filters} tenantId={activeTenant?.id}
          balanceLabel={balance !== 'all' ? BALANCE_FILTERS.find(option => option.value === balance)?.label : ''} />
      )}
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        {list.error && <div role="alert" style={{ padding: 16 }}>{list.error.message}</div>}
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Nomi</th>
                {canMoney && <th>Hisob</th>}
                {(canManage || canMoney) && <th aria-label="Amallar" />}
                <th>Telefon</th><th>Direktor / buxgalter</th><th>STIR</th><th>Yuridik nomi va manzili</th>
              </tr>
            </thead>
            <tbody>
              {list.loading && !list.items.length && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24 }}><IlbiLoader size={40} inline /></td></tr>}
              {!list.loading && !list.items.length && !list.error && (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>Ta’minotchi topilmadi.</td></tr>
              )}
              {list.items.map(supplier => (
                <tr key={supplier.id} style={supplier.is_active ? undefined : { opacity: 0.6 }}>
                  <td><strong>{supplier.name}</strong>{supplier.note && <div><small style={{ color: 'var(--text-muted)' }}>{supplier.note}</small></div>}</td>
                  {canMoney && <td data-testid="supplier-balance"><BalanceCell balances={supplier.balances} /></td>}
                  {(canManage || canMoney) && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div className="supplier-actions">
                      {canPay && (
                        <button type="button" className={`btn ${balanceEntries(supplier.balances).length ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPaying(supplier)} aria-label={`${supplier.name}: to‘lash`} title="To‘lov yoki qaytgan pulni yozish"><Wallet size={15} /> To‘lov</button>
                      )}
                      {canMoney && (
                        <button type="button" className="btn btn-secondary" onClick={() => setStatementFor(supplier)} aria-label={`${supplier.name}: hisob-kitob (akt-sverka)`} title="Hamma qabul va to‘lovlar (akt-sverka)"><ScrollText size={15} /> Tarix</button>
                      )}
                      {canManage && (
                        <>
                          <button type="button" className="table-action-btn" onClick={() => setEditing(supplier)} aria-label={`${supplier.name}: tahrirlash`} title="Tahrirlash"><Pencil size={16} /></button>
                          <button type="button" className="table-action-btn" onClick={() => toggleActive(supplier)}
                            aria-label={`${supplier.name}: ${supplier.is_active ? 'arxivlash' : 'tiklash'}`} title={supplier.is_active ? 'Arxivlash' : 'Tiklash'}>
                            {supplier.is_active ? <Archive size={16} /> : <RotateCcw size={16} />}
                          </button>
                        </>
                      )}
                      </div>
                    </td>
                  )}
                  <td>{supplier.phone_number || '—'}</td>
                  <td>{[supplier.director_phone, supplier.accountant_phone].filter(Boolean).join(' / ') || '—'}</td>
                  <td>{supplier.tax_id || '—'}</td>
                  <td>{[supplier.legal_name, supplier.legal_address].filter(Boolean).join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.total > 20 && <div style={{ padding: 12 }}><Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} /></div>}
      </div>
      <SupplierForm supplier={editing} canOpen={isOwner && canMoney} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); moneyChanged(); }} />
      {canMoney && (
      <SupplierStatementModal
        supplier={statementFor}
        canPay={canPay}
        refreshKey={statementRevision}
        onPay={() => setPaying(statementFor)}
        onClose={() => setStatementFor(null)}
        onChanged={moneyChanged}
      />
      )}
      {canPay && (
        <SupplierPaymentModal
          supplier={paying}
          onClose={() => setPaying(null)}
          onPaid={() => { setPaying(null); moneyChanged(); }}
        />
      )}
    </div>
  );
}
