import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ClipboardCheck, FilePlus2, FileStack } from 'lucide-react';
import { catalogApi, documentsApi, stocktakesApi, suppliersApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { usePaginatedList } from '../hooks/usePaginatedList';
import { formatDateTime } from '../utils/displayFormat';
import CustomSelect from '../components/common/CustomSelect';
import IlbiLoader from '../components/common/IlbiLoader';
import Pagination from '../components/common/Pagination';
import { STATUSES } from '../components/inventory/documents/documentModel';
import { usePermission } from '../components/inventory/documents/usePermission';
import StocktakeEditor from '../components/inventory/stocktake/StocktakeEditor';
import { SCOPES, categoryOptions, createPayload, moneyMapText, scopeText } from '../components/inventory/stocktake/stocktakeModel';

const HISTORY_FILTERS = [
  { value: 'completed', label: 'Yakunlanganlar' },
  { value: 'cancelled', label: 'Bekor qilinganlar' },
];

function StatusBadge({ status }) {
  const meta = STATUSES[status] || STATUSES.draft;
  return (
    <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', color: meta.color, background: meta.background }}>
      {meta.label}
    </span>
  );
}

/** Draft stocktakes anyone who counts may join, newest first. */
function useOpenStocktakes(enabled) {
  const { activeTenant } = useTenant();
  const [state, setState] = useState({ rows: null, error: null });
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    stocktakesApi.open({ signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setState({ rows: Array.isArray(rows) ? rows : [], error: null }); })
      .catch(error => { if (!controller.signal.aborted) setState({ rows: [], error }); });
    return () => controller.abort();
  }, [enabled, activeTenant?.id]);
  return state;
}

function OpenStocktakes({ rows, error, canManage }) {
  const navigate = useNavigate();
  return (
    <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 10 }} data-testid="open-stocktakes">
      <h3 style={{ margin: 0, fontSize: 16 }}>Ochiq inventarizatsiyalar</h3>
      {error && <div role="alert">{error.message}</div>}
      {!rows && <div style={{ display: 'grid', placeItems: 'center', padding: 18 }}><IlbiLoader size={36} inline /></div>}
      {rows && !rows.length && !error && (
        <p style={{ margin: 0, color: 'var(--text-muted)' }}>
          {canManage ? 'Ochiq inventarizatsiya yo‘q. Sanashni boshlash uchun yangisini yarating.' : 'Ochiq inventarizatsiya yo‘q. Rahbar yangisini ochganda shu yerda ko‘rinadi.'}
        </p>
      )}
      {rows?.length > 0 && (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {rows.map(row => (
            <button key={row.id} type="button" className="glass-card" data-testid="open-stocktake"
              style={{ padding: 14, display: 'grid', gap: 4, textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}
              onClick={() => navigate(`/inventory/stocktakes/${row.id}`)}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <strong>{row.display_number}</strong>
                {row.completion_pending ? <span style={{ fontSize: 12, fontWeight: 700, color: '#b45309' }}>Yakunlanmoqda…</span> : <StatusBadge status="draft" />}
              </span>
              <span>{row.scope_label}</span>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{row.lines_count} ta tovar sanaldi</span>
              {row.note && <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{row.note}</span>}
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{row.created_by_name} · {formatDateTime(row.created_at)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function StocktakeHistory({ showCost }) {
  const navigate = useNavigate();
  const { activeTenant } = useTenant();
  const [status, setStatus] = useState('completed');
  const list = usePaginatedList(documentsApi.list, { kind: 'stocktake', status }, { tenantId: activeTenant?.id });
  const open = id => navigate(`/inventory/stocktakes/${id}`);
  return (
    <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }} data-testid="stocktake-history">
      <div style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Tarix</h3>
        <div style={{ minWidth: 220 }}>
          <CustomSelect value={status} onChange={value => setStatus(String(value))} options={HISTORY_FILTERS} fullWidth />
        </div>
      </div>
      {list.error && <div role="alert" style={{ padding: '0 14px 14px' }}>{list.error.message}</div>}
      <div className="table-responsive">
        <table className="data-table">
          <thead>
            <tr>
              <th>Raqam</th>
              <th>Holat</th>
              <th>Qism</th>
              <th>Sanalgan</th>
              {showCost && <th>Natija (asl narxda)</th>}
              <th>Tuzdi</th>
              <th>{status === 'completed' ? 'Yakunladi' : 'Bekor qilindi'}</th>
            </tr>
          </thead>
          <tbody>
            {list.loading && !list.items.length && (
              <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24 }}><IlbiLoader size={36} inline /></td></tr>
            )}
            {!list.loading && !list.items.length && !list.error && (
              <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                {status === 'completed' ? 'Hali yakunlangan inventarizatsiya yo‘q.' : 'Bekor qilingan inventarizatsiya yo‘q.'}
              </td></tr>
            )}
            {list.items.map(row => (
              <tr key={row.id} style={{ cursor: 'pointer' }} tabIndex={0} onClick={() => open(row.id)}
                onKeyDown={event => { if (event.key === 'Enter') open(row.id); }}>
                <td><strong>{row.display_number}</strong></td>
                <td><StatusBadge status={row.status} /></td>
                <td>{scopeText(row)}</td>
                <td>{row.lines_count}</td>
                {showCost && <td style={{ whiteSpace: 'nowrap' }}>{moneyMapText(row.cost_totals)}</td>}
                <td>{row.created_by_name}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {status === 'completed' ? `${row.completed_by_name || ''} · ${formatDateTime(row.completed_at)}` : formatDateTime(row.cancelled_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.total > 20 && (
        <div style={{ padding: 12 }}>
          <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />
        </div>
      )}
    </div>
  );
}

function StocktakeList() {
  const navigate = useNavigate();
  const can = usePermission();
  const canManage = can('inventory.adjust_stock');
  const seeStock = can('inventory.view_stock');
  const canCount = canManage || can('inventory.count_stock');
  const open = useOpenStocktakes(canCount || seeStock);
  if (!canCount && !seeStock) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Inventarizatsiya uchun ruxsat yo‘q. Rahbaringizdan “Inventarizatsiyada sanash” ruxsatini so‘rang.
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="stocktakes">
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <p style={{ margin: 0, color: 'var(--text-secondary)', maxWidth: 680 }}>
          Bir nechta xodim bir vaqtda skaner bilan sanaydi. Sanash qoldiqni o‘zgartirmaydi: “Yakunlash” bosilganda farqlar bitta amalda tuzatiladi,
          sanagandan keyingi sotuvlar esa saqlanib qoladi.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {seeStock && <Link to="/inventory/documents" className="btn btn-secondary"><FileStack size={16} /> Ombor hujjatlari</Link>}
          {canManage && (
            <button type="button" className="btn btn-primary" onClick={() => navigate('/inventory/stocktakes/new')}>
              <FilePlus2 size={16} /> Yangi inventarizatsiya
            </button>
          )}
        </div>
      </div>
      <OpenStocktakes rows={open.rows} error={open.error} canManage={canManage} />
      {seeStock && <StocktakeHistory showCost={can('catalog.view_cost_price')} />}
    </div>
  );
}

/** A new stocktake: the whole shop, one category with its subcategories, or what is left from one supplier. */
function StocktakeNew() {
  const navigate = useNavigate();
  const toast = useToast();
  const can = usePermission();
  const { activeTenant } = useTenant();
  const canManage = can('inventory.adjust_stock');
  const showSupplier = can('inventory.view_supplier');
  const [scope, setScope] = useState('all');
  const [categoryId, setCategoryId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [note, setNote] = useState('');
  const [categories, setCategories] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [busy, setBusy] = useState(false);
  const open = useOpenStocktakes(canManage);

  useEffect(() => {
    if (!canManage) return undefined;
    const controller = new AbortController();
    catalogApi.getCategories()
      .then(rows => { if (!controller.signal.aborted) setCategories(categoryOptions(rows?.results || rows)); })
      .catch(() => {});
    return () => controller.abort();
  }, [canManage, activeTenant?.id]);

  useEffect(() => {
    if (!canManage || !showSupplier) return undefined;
    const controller = new AbortController();
    suppliersApi.list({ active: 'true' }, { signal: controller.signal })
      .then(rows => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(rows) ? rows : rows?.results || [];
        setSuppliers(list.map(row => ({ value: String(row.id), label: row.name })));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [canManage, showSupplier, activeTenant?.id]);

  if (!canManage) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24, display: 'grid', gap: 12 }}>
        <span>Inventarizatsiyani ochish uchun “Qoldiqni tuzatish” ruxsati kerak.</span>
        <Link to="/inventory/stocktakes" className="btn btn-secondary" style={{ justifySelf: 'start' }}>Ro‘yxatga qaytish</Link>
      </div>
    );
  }

  const scopes = SCOPES.filter(item => item.value !== 'supplier' || showSupplier);
  const missing = (scope === 'category' && !categoryId) || (scope === 'supplier' && !supplierId);
  const submit = async event => {
    event.preventDefault();
    if (missing || busy) return;
    setBusy(true);
    try {
      const data = await documentsApi.create(createPayload({ scope, categoryId, supplierId, note }));
      toast.success(`${data.display_number} ochildi. Sanashni boshlang.`);
      navigate(`/inventory/stocktakes/${data.id}`, { replace: true });
    } catch (error) {
      toast.error(error.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 16, maxWidth: 760 }} data-testid="stocktake-new">
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/inventory/stocktakes')} aria-label="Inventarizatsiyalar ro‘yxatiga qaytish">
          <ArrowLeft size={16} />
        </button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Yangi inventarizatsiya</h2>
      </div>
      <div className="glass-card" style={{ padding: 18, display: 'grid', gap: 14 }}>
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Nimani sanaymiz?</legend>
          {scopes.map(item => (
            <label key={item.value} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="radio" name="stocktake-scope" value={item.value} checked={scope === item.value} onChange={() => setScope(item.value)} />
              <span>{item.label}</span>
            </label>
          ))}
        </fieldset>
        {scope === 'category' && (
          <div style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Kategoriya</span>
            <CustomSelect value={categoryId} onChange={value => setCategoryId(String(value))} fullWidth searchable
              options={[{ value: '', label: 'Kategoriyani tanlang' }, ...categories]} />
          </div>
        )}
        {scope === 'supplier' && (
          <div style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Ta’minotchi</span>
            <CustomSelect value={supplierId} onChange={value => setSupplierId(String(value))} fullWidth searchable
              options={[{ value: '', label: 'Ta’minotchini tanlang' }, ...suppliers]} />
            <small style={{ color: 'var(--text-muted)' }}>Shu ta’minotchidan kirim qilingan va omborda hali qolgan tovarlar sanaladi.</small>
          </div>
        )}
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Izoh (komissiya, sabab)</span>
          <textarea className="input-field" rows={3} value={note} maxLength={1000} onChange={event => setNote(event.target.value)}
            placeholder="Masalan: oylik inventarizatsiya, komissiya: A. Karimov, B. Aliyeva" />
        </label>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
          Ochilgandan keyin xodimlar skaner yoki kamera bilan sanaydi. Sanalmagan tovarlar ro‘yxati, Excel orqali yuklash va dalolatnoma chop etish shu hujjatda bo‘ladi.
        </p>
        {open.rows?.length > 0 && (
          <div role="status" style={{ padding: 12, borderRadius: 12, background: 'rgba(245, 158, 11, 0.12)', color: '#92400e', fontSize: 13 }}>
            Hozir ochiq: {open.rows.map(row => `${row.display_number} (${row.scope_label})`).join(', ')}. Bir tovarni ikki inventarizatsiyada sanamang.
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/inventory/stocktakes')}>Orqaga</button>
          <button type="submit" className="btn btn-primary" disabled={missing || busy}>
            <ClipboardCheck size={16} /> {busy ? 'Ochilmoqda…' : 'Inventarizatsiyani ochish'}
          </button>
        </div>
      </div>
    </form>
  );
}

export default function Stocktakes({ mode }) {
  const { documentId } = useParams();
  if (documentId) return <StocktakeEditor key={documentId} documentId={Number(documentId)} />;
  if (mode === 'new') return <StocktakeNew />;
  return <StocktakeList />;
}
