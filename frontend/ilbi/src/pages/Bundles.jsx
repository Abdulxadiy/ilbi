import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Boxes, FilePlus2, Plus, Search } from 'lucide-react';
import { bundlesApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { useConfirm } from '../context/ConfirmContext';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import { usePermission } from '../components/inventory/documents/usePermission';
import { documentPath } from '../components/inventory/documents/documentModel';
import BundleRecipeForm from '../components/bundles/BundleRecipeForm';
import VariantSearchBox from '../components/inventory/documents/VariantSearchBox';
import CustomSelect from '../components/common/CustomSelect';
import IlbiLoader from '../components/common/IlbiLoader';
import Modal from '../components/common/Modal';
import Pagination from '../components/common/Pagination';
import { formatMoney, formatNumber } from '../utils/displayFormat';
import { recipeText } from '../utils/bundles';

const ACTIVE_OPTIONS = [
  { value: 'all', label: 'Hammasi' },
  { value: 'true', label: 'Amalda' },
  { value: 'false', label: 'To‘xtatilgan' },
];

/**
 * Bundles (F-12): products the shop makes out of others. This page owns the recipes;
 * assembling and taking apart are warehouse documents, so the buttons on each card open the
 * document editor with that bundle's kind.
 *
 * Reading needs "Mahsulotlarni ko‘rish", writing needs "Mahsulotni tahrirlash" — a bundle is
 * a product, and its recipe says what that product is.
 */
export default function Bundles() {
  const can = usePermission();
  const toast = useToast();
  const confirm = useConfirm();
  const { activeTenant } = useTenant();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState('all');
  const [editing, setEditing] = useState(null);
  const [picking, setPicking] = useState(false);
  const settled = useDebouncedValue(search.trim());
  const canRead = can('catalog.view_product');
  const canWrite = can('catalog.change_product');
  const canMove = can('inventory.adjust_stock');
  const showCost = can('catalog.view_cost_price');
  const list = usePaginatedList(
    bundlesApi.list,
    { search: settled, active: active === 'all' ? undefined : active },
    { tenantId: activeTenant?.id, enabled: canRead },
  );

  const remove = async row => {
    const sure = await confirm({
      title: 'To‘plam tarkibini o‘chirish',
      message: `«${row.name}» tarkibi o‘chiriladi. Tovar o‘zi katalogda qoladi, lekin uni yig‘ib bo‘lmaydi.`,
      confirmText: 'Ha, o‘chirish',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
    if (!sure) return;
    try {
      await bundlesApi.remove(row.id);
      toast.success(`«${row.name}» tarkibi o‘chirildi`);
      list.refresh();
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Tarkibni o‘chirib bo‘lmadi.');
    }
  };

  const toggle = async row => {
    try {
      await bundlesApi.update(row.id, { is_active: !row.is_active });
      toast.success(row.is_active ? `«${row.name}» to‘xtatildi` : `«${row.name}» yoqildi`);
      list.refresh();
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Tarkibni o‘zgartirib bo‘lmadi.');
    }
  };

  if (!canRead) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        To‘plamlarni ko‘rish uchun “Mahsulotlarni ko‘rish” ruxsati kerak. Do‘kon egasidan so‘rang.
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="bundles-page">
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <p style={{ margin: 0, color: 'var(--text-secondary)', maxWidth: 640 }}>
          To‘plam — do‘kon o‘zi yasaydigan tovar: masalan ikki choy va to‘rt piyoladan iborat sovg‘a.
          Bitta to‘plamga nima kirishini shu yerda yozasiz. Yig‘ish va ajratish ombor hujjati bilan
          bo‘ladi: hech narsa yo‘qolmaydi, qiymat tovarlardan to‘plamga o‘tadi va qaytadi.
        </p>
        {canWrite && (
          <button type="button" className="btn btn-primary" onClick={() => setPicking(true)}>
            <Plus size={16} /> Yangi to‘plam
          </button>
        )}
      </div>

      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <div style={{ position: 'relative' }}>
          <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search}
            placeholder="To‘plam nomi yoki SKU" aria-label="To‘plam qidirish"
            onChange={event => setSearch(event.target.value)} />
        </div>
        <CustomSelect value={active} onChange={value => setActive(String(value))} options={ACTIVE_OPTIONS} fullWidth />
      </div>

      {list.error && <div className="glass-card" role="alert" style={{ padding: 16 }}>{list.error.message}</div>}

      <div style={{ display: 'grid', gap: 12 }} aria-busy={list.loading}>
        {list.loading && !list.items.length && (
          <div className="glass-card" style={{ padding: 28, display: 'grid', placeItems: 'center' }}><IlbiLoader size={44} inline /></div>
        )}
        {!list.loading && !list.items.length && !list.error && (
          <div className="glass-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
            Hali to‘plam yo‘q. “Yangi to‘plam” bilan katalogdagi tovarni tanlab, tarkibini yozing.
          </div>
        )}
        {list.items.map(row => (
          <article key={row.id} className="glass-card" data-testid={`bundle-${row.id}`}
            style={{ padding: 16, display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' }}>
              <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 36, height: 36, borderRadius: 10, background: 'var(--surface-raised, rgba(148,163,184,0.16))' }}>
                <Boxes size={18} />
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>{row.name}</h3>
                <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 13 }} data-testid={`bundle-recipe-${row.id}`}>
                  {recipeText(row)}
                </p>
                {row.note && <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 12.5 }}>{row.note}</p>}
              </div>
              <span style={{
                padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, border: '1px solid',
                color: row.is_active ? 'var(--accent-emerald)' : 'var(--text-muted)',
                borderColor: row.is_active ? 'var(--accent-emerald)' : 'var(--border-subtle)',
              }}>
                {row.is_active ? 'Amalda' : 'To‘xtatilgan'}
              </span>
            </div>

            <dl style={{ margin: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
              <div>
                <dt style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Hozir yasash mumkin</dt>
                <dd style={{ margin: 0, fontWeight: 700 }} data-testid={`bundle-buildable-${row.id}`}>{row.buildable} ta</dd>
              </div>
              <div>
                <dt style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Omborda to‘plam</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>
                  {row.components?.length ? formatNumber(row.stock ?? 0, 3) : '—'}
                </dd>
              </div>
              {showCost && (
                <div>
                  <dt style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Bitta to‘plam asl narxi</dt>
                  <dd style={{ margin: 0, fontWeight: 700 }} data-testid={`bundle-cost-${row.id}`}>
                    {row.cost_price == null ? '—' : formatMoney(Number(row.cost_price), row.currency)}
                  </dd>
                </div>
              )}
            </dl>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {canMove && row.is_active && (
                <Link to={documentPath('assemble')} className="btn btn-primary">
                  <FilePlus2 size={16} /> Yig‘ish
                </Link>
              )}
              {canMove && row.is_active && (
                <Link to={documentPath('disassemble')} className="btn btn-secondary">
                  <FilePlus2 size={16} /> Ajratish
                </Link>
              )}
              {canWrite && (
                <button type="button" className="btn btn-secondary" onClick={() => setEditing({ row })}>Tarkibni tahrirlash</button>
              )}
              {canWrite && (
                <button type="button" className="btn btn-secondary" onClick={() => toggle(row)}>
                  {row.is_active ? 'To‘xtatish' : 'Yoqish'}
                </button>
              )}
              {canWrite && (
                <button type="button" className="btn btn-secondary" style={{ color: 'var(--accent-rose)' }} onClick={() => remove(row)}>
                  O‘chirish
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {list.total > 20 && (
        <div className="glass-card" style={{ padding: 12 }}>
          <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />
        </div>
      )}

      <Modal isOpen={picking} onClose={() => setPicking(false)} title="To‘plam bo‘ladigan tovarni tanlang" maxWidth={620}>
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
            To‘plam ham oddiy tovar: avval uni katalogga qo‘shing (narxi bilan), keyin shu yerdan
            tanlab, nimadan yasalishini yozing.
          </p>
          <VariantSearchBox onPick={variant => { setPicking(false); setEditing({ variant }); }} autoFocus />
        </div>
      </Modal>

      {editing && (
        <BundleRecipeForm
          key={editing.row?.id ?? `new-${editing.variant?.id}`}
          open
          row={editing.row}
          variant={editing.variant}
          showCost={showCost}
          onClose={() => setEditing(null)}
          onSaved={saved => {
            setEditing(null);
            toast.success(editing.row ? `«${saved.name}» tarkibi saqlandi` : `«${saved.name}» to‘plami qo‘shildi`);
            list.refresh();
          }}
        />
      )}
    </div>
  );
}
