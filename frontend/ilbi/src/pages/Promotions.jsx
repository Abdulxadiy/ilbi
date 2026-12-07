import { useCallback, useEffect, useMemo, useState } from 'react';
import { Gift, Percent, Plus, Search } from 'lucide-react';
import { catalogApi, salesApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { useConfirm } from '../context/ConfirmContext';
import { usePermission } from '../components/inventory/documents/usePermission';
import { categoryOptions } from '../components/inventory/stocktake/stocktakeModel';
import { useDebouncedValue } from '../hooks/usePaginatedList';
import PromotionForm from '../components/promotions/PromotionForm';
import { PROMOTION_FILTERS, STATUS_TONES, periodText, resultsText } from '../utils/promotionForm';
import '../components/promotions/Promotions.css';

/**
 * Promotions (F-11): "buy N, get M free" and percent off for a period. The till applies the
 * running ones by itself; this page lists them with their results, and creates, changes, stops
 * and deletes them ("Aksiyalarni boshqarish"). A promotion receipts already used is stopped,
 * not deleted, so its results stay readable.
 */
export default function Promotions() {
  const can = usePermission();
  const toast = useToast();
  const confirm = useConfirm();
  const { activeTenant } = useTenant();
  const tenantId = activeTenant?.id ?? null;
  const allowed = can('sales.manage_promotions');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const query = useDebouncedValue(search.trim());
  const [state, setState] = useState({ key: null, rows: [], error: null });
  const [reloads, setReloads] = useState(0);
  const [editing, setEditing] = useState(null);
  const [categories, setCategories] = useState([]);
  const key = `${tenantId}|${filter}|${query}|${reloads}`;
  const loading = state.key !== key;
  const reload = () => setReloads(count => count + 1);

  useEffect(() => {
    if (!allowed) return undefined;
    const controller = new AbortController();
    salesApi.getPromotions({ holat: filter, q: query }, { signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setState({ key, rows: Array.isArray(rows) ? rows : rows?.results || [], error: null }); })
      .catch(error => { if (!controller.signal.aborted) setState({ key, rows: [], error }); });
    return () => controller.abort();
  }, [allowed, filter, query, key]);

  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    catalogApi.getCategories()
      .then(rows => { if (current) setCategories(rows?.results || rows || []); })
      .catch(() => { if (current) setCategories([]); });
    return () => { current = false; };
  }, [allowed, tenantId]);

  const categoryChoices = useMemo(
    () => categoryOptions(categories.filter(row => !row.currency || row.currency === 'UZS')),
    [categories],
  );

  const toggle = useCallback(async row => {
    try {
      await salesApi.updatePromotion(row.id, { is_active: !row.is_active });
      toast.success(row.is_active ? `«${row.name}» to‘xtatildi` : `«${row.name}» yoqildi`);
      reload();
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Aksiyani o‘zgartirib bo‘lmadi.');
    }
  }, [toast]);

  const remove = useCallback(async row => {
    const sure = await confirm({
      title: 'Aksiyani o‘chirish',
      message: `«${row.name}» butunlay o‘chiriladi. Bu amal audit jurnaliga yoziladi.`,
      confirmText: 'Ha, o‘chirish',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
    if (!sure) return;
    try {
      await salesApi.deletePromotion(row.id);
      toast.success(`«${row.name}» o‘chirildi`);
      reload();
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Aksiyani o‘chirib bo‘lmadi.');
    }
  }, [confirm, toast]);

  if (!allowed) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Aksiyalarni ko‘rish va sozlash uchun “Aksiyalarni boshqarish” ruxsati kerak. Do‘kon egasidan so‘rang.
        Kassada aksiyalar baribir o‘zi qo‘llanadi.
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="promotions-page">
      <div className="glass-card promotion-toolbar">
        <div role="tablist" aria-label="Aksiya holati" className="promotion-choice">
          {PROMOTION_FILTERS.map(item => (
            <button key={item.key || 'all'} type="button" role="tab" aria-selected={filter === item.key}
              className={filter === item.key ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setFilter(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="promotion-search">
          <Search size={15} />
          <input className="input-field" value={search} placeholder="Aksiya nomidan qidirish" aria-label="Aksiya nomidan qidirish"
            onChange={event => setSearch(event.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ row: null })}>
          <Plus size={16} /> Yangi aksiya
        </button>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13, flexBasis: '100%' }}>
          Kassa amaldagi aksiyalarni o‘zi qo‘llaydi: sovg‘a tovarlar bepul bo‘ladi, foizli aksiya narxdan tushadi, chekda va
          hisobotlarda “Aksiya” bo‘lib ko‘rinadi. Kassir chegirmasi aksiya narxidan hisoblanadi.
        </p>
      </div>

      {state.error && <div className="glass-card" role="alert" style={{ padding: 16 }}>{state.error.message}</div>}

      <div className="promotion-list" aria-busy={loading} style={{ opacity: loading ? 0.6 : 1 }}>
        {!loading && !state.error && state.rows.length === 0 && (
          <div className="glass-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
            {filter || query ? 'Bu filtrga mos aksiya yo‘q.' : 'Hali aksiya yo‘q. “Yangi aksiya” bilan birinchisini qo‘shing.'}
          </div>
        )}
        {state.rows.map(row => (
          <article key={row.id} className="glass-card promotion-card" data-testid={`promotion-${row.id}`}>
            <div className="promotion-card-head">
              <span className="promotion-icon" aria-hidden="true">{row.kind === 'gift' ? <Gift size={18} /> : <Percent size={18} />}</span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h3>{row.name}</h3>
                <p>{row.text}</p>
              </div>
              <span className="promotion-status" style={{ color: STATUS_TONES[row.status], borderColor: STATUS_TONES[row.status] }}>
                {row.status_display}
              </span>
            </div>
            <dl className="promotion-facts">
              <div><dt>Turi</dt><dd>{row.kind_display}</dd></div>
              <div><dt>Muddat</dt><dd>{periodText(row)}</dd></div>
              <div><dt>Natija</dt><dd data-testid={`promotion-results-${row.id}`}>{resultsText(row.stats)}</dd></div>
            </dl>
            <div className="promotion-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setEditing({ row })}>Tahrirlash</button>
              <button type="button" className="btn btn-secondary" onClick={() => toggle(row)}>
                {row.is_active ? 'To‘xtatish' : 'Yoqish'}
              </button>
              {Number(row.stats?.receipts) === 0 && (
                <button type="button" className="btn btn-secondary" style={{ color: 'var(--accent-rose)' }} onClick={() => remove(row)}>
                  O‘chirish
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {editing && (
        <PromotionForm
          key={editing.row?.id ?? 'new'}
          open
          row={editing.row}
          categoryChoices={categoryChoices}
          onClose={() => setEditing(null)}
          onSaved={saved => {
            setEditing(null);
            toast.success(editing.row ? `«${saved.name}» saqlandi` : `«${saved.name}» qo‘shildi`);
            reload();
          }}
        />
      )}
    </div>
  );
}
