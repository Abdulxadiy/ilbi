import { useCallback, useEffect, useState } from 'react';
import { Archive, History, Pencil, Plus, RotateCcw, ScrollText, Search, Wallet } from 'lucide-react';
import { suppliersApi } from '../api/client';
import { useConfirm } from '../context/ConfirmContext';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import CustomSelect from '../components/common/CustomSelect';
import IlbiLoader from '../components/common/IlbiLoader';
import Modal from '../components/common/Modal';
import Pagination from '../components/common/Pagination';
import { usePermission } from '../components/inventory/documents/usePermission';
import SupplierPaymentModal from '../components/inventory/suppliers/SupplierPaymentModal';
import SupplierStatementModal from '../components/inventory/suppliers/SupplierStatementModal';
import { BALANCE_FILTERS, amountsText, balanceEntries, moneyOf } from '../components/inventory/suppliers/supplierMoney';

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

function SupplierFormFields({ supplier, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => Object.fromEntries(Object.keys(EMPTY).map(key => [key, supplier[key] || ''])));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    try {
      const saved = supplier?.id ? await suppliersApi.update(supplier.id, form) : await suppliersApi.create(form);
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

function SupplierForm({ supplier, onClose, onSaved }) {
  return (
    <Modal isOpen={Boolean(supplier)} onClose={onClose} title={supplier?.id ? 'Ta’minotchini tahrirlash' : 'Yangi ta’minotchi'} maxWidth={620}>
      {supplier && <SupplierFormFields key={supplier.id || 'new'} supplier={supplier} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function BalanceCell({ balances }) {
  const entries = balanceEntries(balances);
  if (!entries.length) return <span style={{ color: 'var(--text-muted)' }}>0</span>;
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      {entries.map(entry => (
        <span key={entry.currency} style={{ whiteSpace: 'nowrap', fontWeight: 600, color: entry.owed ? 'var(--danger, #b91c1c)' : 'var(--success, #047857)' }}>
          {moneyOf(Math.abs(entry.amount), entry.currency)}
          <small style={{ fontWeight: 400 }}> {entry.owed ? 'qarzimiz' : 'avans'}</small>
        </span>
      ))}
    </div>
  );
}

function SummaryBar({ summary }) {
  if (!summary) return null;
  const items = [
    ['Ta’minotchilarga qarzimiz', amountsText(summary.owed), `${summary.suppliers_owed} ta ta’minotchi`],
    ['Ta’minotchilardagi avansimiz', amountsText(summary.advance), null],
    ['Muddati o‘tgan to‘lovlar', amountsText(summary.overdue), summary.overdue_documents ? `${summary.overdue_documents} ta kirim hujjati` : null],
  ];
  return (
    <div className="glass-card" data-testid="supplier-summary" style={{ padding: 14, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
      {items.map(([label, value, hint]) => (
        <div key={label} style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{label}</span>
          <strong style={{ fontSize: 18 }}>{value}</strong>
          {hint && <small style={{ color: 'var(--text-muted)' }}>{hint}</small>}
        </div>
      ))}
    </div>
  );
}

export default function Suppliers() {
  const can = usePermission();
  const toast = useToast();
  const confirm = useConfirm();
  const { activeTenant } = useTenant();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState('true');
  const [editing, setEditing] = useState(null);
  const [historyNames, setHistoryNames] = useState([]);
  const [balance, setBalance] = useState('all');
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
    <div style={{ display: 'grid', gap: 16 }} data-testid="suppliers-page">
      {canMoney && <SummaryBar summary={summary} />}
      {canManage && historyNames.length > 0 && (
        <div className="glass-card" role="status" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Oldingi kirimlarda {historyNames.length} ta ta’minotchi nomi yozilgan, lekin kartasi yo‘q.</span>
          <button type="button" className="btn btn-secondary" onClick={importHistory}><History size={16} /> Kirim tarixidan qo‘shish</button>
        </div>
      )}
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 10, gridTemplateColumns: canMoney ? 'minmax(220px, 2fr) minmax(150px, 1fr) minmax(160px, 1fr) auto' : 'minmax(220px, 2fr) minmax(160px, 1fr) auto', alignItems: 'center' }}>
        <div style={{ position: 'relative' }}>
          <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search}
            placeholder="Nomi, STIR yoki telefon" aria-label="Ta’minotchi qidirish" onChange={event => setSearch(event.target.value)} />
        </div>
        <CustomSelect value={active} onChange={value => setActive(String(value))} fullWidth
          options={[{ value: 'true', label: 'Faol' }, { value: 'false', label: 'Arxivlangan' }, { value: 'all', label: 'Hammasi' }]} />
        {canMoney && <CustomSelect value={balance} onChange={value => setBalance(String(value))} fullWidth options={BALANCE_FILTERS} />}
        {canManage && <button type="button" className="btn btn-primary" onClick={() => setEditing({})}><Plus size={16} /> Yangi ta’minotchi</button>}
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        {list.error && <div role="alert" style={{ padding: 16 }}>{list.error.message}</div>}
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Nomi</th><th>Telefon</th><th>Direktor / buxgalter</th><th>STIR</th><th>Yuridik nomi va manzili</th>
                {canMoney && <th>Hisob-kitob</th>}
                {(canManage || canMoney) && <th aria-label="Amallar" />}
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
                  <td>{supplier.phone_number || '—'}</td>
                  <td>{[supplier.director_phone, supplier.accountant_phone].filter(Boolean).join(' / ') || '—'}</td>
                  <td>{supplier.tax_id || '—'}</td>
                  <td>{[supplier.legal_name, supplier.legal_address].filter(Boolean).join(', ') || '—'}</td>
                  {canMoney && <td data-testid="supplier-balance"><BalanceCell balances={supplier.balances} /></td>}
                  {(canManage || canMoney) && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canPay && (
                        <button type="button" className="table-action-btn" onClick={() => setPaying(supplier)} aria-label={`${supplier.name}: to‘lash`} title="To‘lash"><Wallet size={16} /></button>
                      )}
                      {canMoney && (
                        <button type="button" className="table-action-btn" onClick={() => setStatementFor(supplier)} aria-label={`${supplier.name}: hisob-kitob (akt-sverka)`} title="Hisob-kitob (akt-sverka)"><ScrollText size={16} /></button>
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
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.total > 20 && <div style={{ padding: 12 }}><Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} /></div>}
      </div>
      <SupplierForm supplier={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.refresh(); }} />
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
