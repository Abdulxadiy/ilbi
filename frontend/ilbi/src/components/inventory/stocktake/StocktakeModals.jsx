import { useEffect, useState } from 'react';
import { FileSpreadsheet, Search, Upload } from 'lucide-react';
import { stocktakesApi } from '../../../api/client';
import { useConfirm } from '../../../context/ConfirmContext';
import { useToast } from '../../../context/ToastContext';
import { useDebouncedValue } from '../../../hooks/usePaginatedList';
import { downloadFile } from '../../../utils/downloadFile';
import CustomSelect from '../../common/CustomSelect';
import IlbiLoader from '../../common/IlbiLoader';
import Modal from '../../common/Modal';
import Pagination from '../../common/Pagination';
import { importResultText, parseCount, quantityText } from './stocktakeModel';

function UncountedRow({ row, showStock, onCount }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    try { if (await onCount(row, text)) setText(''); } finally { setBusy(false); }
  };
  return (
    <tr>
      <td>
        <strong>{row.product_name}</strong>{row.variant_name ? ` / ${row.variant_name}` : ''}
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {[row.sku, row.barcode, row.category_name].filter(Boolean).join(' · ')}{row.is_active ? '' : ' · arxivda'}
        </div>
      </td>
      {showStock && <td style={{ whiteSpace: 'nowrap' }}>{quantityText(row.stock_quantity, row.unit)}</td>}
      <td>
        <form onSubmit={submit} style={{ display: 'flex', gap: 6 }}>
          <input className="input-field" style={{ width: 100, padding: '6px 8px' }} inputMode="decimal" value={text}
            aria-label={`${row.product_name}: sanalgan`} placeholder={row.unit} onChange={event => setText(event.target.value)} />
          <button type="submit" className="btn btn-secondary" style={{ padding: '6px 10px' }} disabled={busy || !text.trim()}>Yozish</button>
        </form>
      </td>
    </tr>
  );
}

/**
 * Goods of the stocktake's part that the system holds and nobody has counted yet.
 * Each can be counted here; a manager may write zero for all of them at the end.
 */
export function UncountedModal({ isOpen, onClose, document, showStock, canManage, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [zeroing, setZeroing] = useState(false);
  const settled = useDebouncedValue(search.trim());
  const requestKey = isOpen ? `${document.id}:${page}:${settled}:${reload}` : '';

  useEffect(() => {
    if (!requestKey) return undefined;
    const controller = new AbortController();
    stocktakesApi.uncounted(document.id, { page, page_size: 20, search: settled }, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setData({ key: requestKey, ...result }); setError(null); } })
      .catch(failure => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, [requestKey, document.id, page, settled]);

  const count = async (row, text) => {
    const parsed = parseCount(text, row.unit);
    if (parsed.error) { toast.error(parsed.error); return false; }
    try {
      await stocktakesApi.count(document.id, { product_variant_id: row.product_variant, quantity: parsed.value, mode: 'set' });
      toast.success(`${row.product_name}: ${quantityText(parsed.value, row.unit)} yozildi.`);
      setReload(value => value + 1);
      onChanged();
      return true;
    } catch (failure) { toast.error(failure.message); return false; }
  };

  const zeroAll = async () => {
    const total = data?.count || 0;
    const accepted = await confirm({
      title: 'Sanalmaganlarni 0 deb yozish',
      message: `${total} ta tovar topilmadi deb yoziladi: yakunlanganda ularning qoldig‘i 0 bo‘ladi. Avval barcha javonlar sanalganiga ishonch hosil qiling.`,
      confirmText: '0 deb yozish',
      cancelText: 'Orqaga',
      type: 'warning',
    });
    if (!accepted) return;
    setZeroing(true);
    try {
      const result = await stocktakesApi.zeroUncounted(document.id);
      toast.success(`${result.added} ta sanalmagan tovar 0 deb yozildi.`);
      onChanged();
      onClose();
    } catch (failure) { toast.error(failure.message); } finally { setZeroing(false); }
  };

  const loading = Boolean(requestKey) && data?.key !== requestKey && !error;
  const rows = data?.results || [];
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Sanalmagan tovarlar" maxWidth={760}>
      {isOpen && (
        <div style={{ display: 'grid', gap: 12 }} data-testid="stocktake-uncounted">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Tizimda qoldig‘i bor, lekin hali hech kim sanamagan tovarlar. Topilganini shu yerda yozing; topilmaganlari yakunlashdan oldin 0 deb yoziladi.
          </p>
          <div style={{ position: 'relative' }}>
            <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search} aria-label="Sanalmaganlardan qidirish"
              placeholder="Nomi, SKU yoki shtrix-kod" onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </div>
          {error && <div role="alert">{error.message}</div>}
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Tovar</th>{showStock && <th>Tizimda</th>}<th>Sanalgan</th></tr></thead>
              <tbody>
                {loading && !rows.length && <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20 }}><IlbiLoader size={36} inline /></td></tr>}
                {!loading && !rows.length && !error && (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>Sanalmagan tovar qolmadi.</td></tr>
                )}
                {rows.map(row => <UncountedRow key={row.product_variant} row={row} showStock={showStock} onCount={count} />)}
              </tbody>
            </table>
          </div>
          {(data?.count || 0) > 20 && <Pagination currentPage={page} totalItems={data.count} pageSize={20} onPageChange={setPage} />}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
            <span style={{ color: 'var(--text-muted)' }}>Jami: {data?.count ?? '…'} ta</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
              {canManage && (
                <button type="button" className="btn btn-primary" onClick={zeroAll} disabled={zeroing || !data?.count}>
                  {zeroing ? 'Yozilmoqda…' : 'Hammasini 0 deb yozish'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Counts from an Excel or CSV file: the template's "Sanalgan" column, or any sheet with
 * "Shtrix-kod" or "SKU" and "Sanalgan". A file with a bad row writes nothing. */
export function ImportModal({ isOpen, onClose, document, onChanged }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState('set');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState(null);

  const close = () => { setFile(null); setProblem(null); setMode('set'); onClose(); };
  const template = async () => {
    setBusy('template');
    try {
      const blob = await stocktakesApi.template(document.id);
      downloadFile(blob, `ilbi-${document.display_number}-sanash.xlsx`);
    } catch (failure) { toast.error(failure.message); } finally { setBusy(''); }
  };
  const submit = async event => {
    event.preventDefault();
    if (!file) return;
    setBusy('import');
    setProblem(null);
    try {
      const result = await stocktakesApi.importCounts(document.id, file, mode);
      toast.success(importResultText(result));
      onChanged();
      close();
    } catch (failure) {
      setProblem({ message: failure.message, rows: Array.isArray(failure.data?.rows) ? failure.data.rows : [] });
    } finally { setBusy(''); }
  };
  return (
    <Modal isOpen={isOpen} onClose={close} title="Sanoqni fayldan yuklash" maxWidth={620}>
      {isOpen && (
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid="stocktake-import">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Shablonni yuklab oling, “Sanalgan” ustunini to‘ldiring va qaytarib yuklang. Bo‘sh katak sanalmagan hisoblanadi; bir tovar ikki joyda yozilsa, sonlari qo‘shiladi.
          </p>
          <button type="button" className="btn btn-secondary" style={{ justifySelf: 'start' }} onClick={template} disabled={busy === 'template'}>
            <FileSpreadsheet size={16} /> Shablonni yuklab olish
          </button>
          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Fayl (.xlsx yoki .csv)</span>
            <input className="input-field" type="file" accept=".xlsx,.csv" onChange={event => { setFile(event.target.files?.[0] || null); setProblem(null); }} />
          </label>
          <div style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Sanalgan tovarlarga</span>
            <CustomSelect value={mode} onChange={value => setMode(String(value))} fullWidth
              options={[
                { value: 'set', label: 'Fayldagi son yoziladi (avvalgisining o‘rniga)' },
                { value: 'add', label: 'Fayldagi son qo‘shiladi' },
              ]} />
          </div>
          {problem && (
            <div role="alert" style={{ display: 'grid', gap: 6, padding: 12, borderRadius: 12, background: 'rgba(220, 38, 38, 0.08)', color: '#b91c1c' }}>
              <strong>{problem.message}</strong>
              {problem.rows.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 180, overflow: 'auto' }}>
                  {problem.rows.map(row => <li key={`${row.row}-${row.message}`}>{row.row}-qator: {row.message}</li>)}
                </ul>
              )}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={close}>Yopish</button>
            <button type="submit" className="btn btn-primary" disabled={!file || busy === 'import'}>
              <Upload size={16} /> {busy === 'import' ? 'Yuklanmoqda…' : 'Yuklash'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
