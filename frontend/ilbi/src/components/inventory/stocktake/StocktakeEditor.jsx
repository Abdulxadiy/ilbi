import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, ListChecks, Printer, RefreshCw, Search, Trash2, Upload, XCircle,
} from 'lucide-react';
import { documentsApi, stocktakesApi } from '../../../api/client';
import { useConfirm } from '../../../context/ConfirmContext';
import { useAuth } from '../../../hooks/useAuth';
import { useTenant } from '../../../context/TenantContext';
import { useToast } from '../../../context/ToastContext';
import { useDebouncedValue } from '../../../hooks/usePaginatedList';
import { downloadFile } from '../../../utils/downloadFile';
import { formatDateTime } from '../../../utils/displayFormat';
import { printInvoiceA4 } from '../../common/InvoiceA4Modal';
import CustomSelect from '../../common/CustomSelect';
import IlbiLoader from '../../common/IlbiLoader';
import Modal from '../../common/Modal';
import Pagination from '../../common/Pagination';
import { STATUSES } from '../documents/documentModel';
import { usePermission } from '../documents/usePermission';
import VariantSearchBox from '../documents/VariantSearchBox';
import StocktakePrintSheet from './StocktakePrintSheet';
import { ImportModal, UncountedModal } from './StocktakeModals';
import {
  DIFFERENCE_FILTERS, ORDERINGS, PAGE_SIZE, SYNC_COMPLETE_LIMIT, TONE_COLORS, completionMinutes, countsQuery,
  differenceText, differenceTone, moneyMapText, newOperationKey, parseCount, quantityText, scopeText,
} from './stocktakeModel';

const PRINT_ID = 'printable-stocktake';
const REFRESH_MS = 20000;
const PENDING_POLL_MS = 2000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function StatusBadge({ status }) {
  const meta = STATUSES[status] || STATUSES.draft;
  return (
    <span style={{ padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: meta.color, background: meta.background }}>
      {meta.label}
    </span>
  );
}

function Stat({ label, value, hint, tone, onClick, testId }) {
  const body = (
    <>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>{label}</span>
      <strong style={{ fontSize: 20, color: tone ? TONE_COLORS[tone] : undefined }}>{value}</strong>
      {hint && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{hint}</span>}
    </>
  );
  const style = { display: 'grid', gap: 2, padding: '10px 14px', borderRadius: 14, background: 'var(--surface-muted, rgba(148, 163, 184, 0.1))', textAlign: 'left', minWidth: 0 };
  return onClick
    ? <button type="button" data-testid={testId} style={{ ...style, border: 0, font: 'inherit', color: 'inherit', cursor: 'pointer' }} onClick={onClick}>{body}</button>
    : <div data-testid={testId} style={style}>{body}</div>;
}

function Summary({ document, showCost, onUncounted, onChanged }) {
  const summary = document.stocktake;
  if (!summary) return null;
  const draft = document.status === 'draft';
  const shortage = showCost ? document.stocktake_cost?.shortage : summary.shortage_sale;
  const surplus = showCost ? document.stocktake_cost?.surplus : summary.surplus_sale;
  return (
    <div className="glass-card" data-testid="stocktake-summary" style={{ padding: 14, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
      <Stat label="Sanalgan" value={summary.counted_lines} hint="tovar" />
      <Stat label="Kamomad" value={summary.shortage_lines} hint={moneyMapText(shortage)} tone="shortage" testId="stocktake-shortage" />
      <Stat label="Ortiqcha" value={summary.surplus_lines} hint={moneyMapText(surplus)} tone="surplus" testId="stocktake-surplus" />
      <Stat label="Mos kelgan" value={summary.equal_lines} hint="tovar" />
      {showCost && <Stat label="Natija (asl narxda)" value={moneyMapText(document.cost_totals)} hint="ortiqcha − kamomad" />}
      {draft && <Stat label="Sanalmagan" value={summary.uncounted_lines} hint="ro‘yxatni ochish" onClick={onUncounted} testId="stocktake-uncounted-count" />}
      {draft && summary.changed_lines > 0 && (
        <Stat label="Sanalgandan keyin o‘zgargan" value={summary.changed_lines} hint="ko‘rsatish" tone="changed" onClick={onChanged} testId="stocktake-changed" />
      )}
      {!showCost && <span style={{ alignSelf: 'center', fontSize: 12, color: 'var(--text-muted)' }}>Summalar bugungi sotuv narxida.</span>}
      {showCost && summary.lines_without_cost > 0 && (
        <span style={{ alignSelf: 'center', fontSize: 12, color: 'var(--text-muted)' }}>{summary.lines_without_cost} ta tovarning asl narxi noma’lum, summaga kirmadi.</span>
      )}
    </div>
  );
}

function CountCell({ line, editable, onSet }) {
  const [text, setText] = useState(null);
  const shown = text ?? String(Number(line.quantity));
  const commit = async () => {
    if (text === null || text === String(Number(line.quantity))) { setText(null); return; }
    if (await onSet(line, text)) setText(null);
  };
  if (!editable) return <strong>{quantityText(line.quantity)}</strong>;
  return (
    <input
      className="input-field"
      style={{ width: 96, padding: '6px 8px', textAlign: 'right' }}
      inputMode="decimal"
      value={shown}
      aria-label={`${line.product_name}: sanalgan`}
      onChange={event => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
        if (event.key === 'Escape') setText(null);
      }}
    />
  );
}

export default function StocktakeEditor({ documentId }) {
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const can = usePermission();
  const { user } = useAuth();
  const { activeTenant } = useTenant();
  const seeStock = can('inventory.view_stock');
  const showCost = seeStock && can('catalog.view_cost_price');
  const canManage = can('inventory.adjust_stock');
  const canCount = canManage || can('inventory.count_stock');

  const [document, setDocument] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [lines, setLines] = useState(null);
  const [linesError, setLinesError] = useState(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [difference, setDifference] = useState('all');
  const [ordering, setOrdering] = useState('recent');
  const [mine, setMine] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState('');
  const [lastCounted, setLastCounted] = useState(null);
  const [uncountedOpen, setUncountedOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [printLines, setPrintLines] = useState(null);
  const completionKey = useRef(null);
  const loaded = useRef(false);
  const settledSearch = useDebouncedValue(search.trim());

  const draft = document?.status === 'draft';
  const pending = Boolean(document?.completion_pending);
  const countable = draft && canCount && !pending;

  const loadDocument = useCallback(async signal => {
    if (seeStock) return documentsApi.get(documentId, { signal });
    // A counter without the right to see stock reads the open counts instead.
    const open = await stocktakesApi.open({ signal });
    const row = (Array.isArray(open) ? open : []).find(item => item.id === documentId);
    if (!row) {
      const closed = new Error('Bu inventarizatsiya ochiq emas: u yakunlangan yoki bekor qilingan.');
      closed.status = 404;
      throw closed;
    }
    return { ...row, kind: 'stocktake', status: 'draft' };
  }, [documentId, seeStock]);

  useEffect(() => {
    const controller = new AbortController();
    loadDocument(controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        loaded.current = true;
        setDocument(data);
        setLoadError(null);
      })
      .catch(error => {
        // A lost refresh keeps the page as it is; a closed or missing stocktake replaces it.
        if (!controller.signal.aborted && (!loaded.current || error.status === 404 || error.status === 403)) setLoadError(error);
      });
    return () => controller.abort();
  }, [loadDocument, refresh, activeTenant?.id]);

  const query = countsQuery({ page, search: settledSearch, difference, ordering, mine });
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    const controller = new AbortController();
    stocktakesApi.counts(documentId, JSON.parse(queryKey), { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) { setLines(data); setLinesError(null); } })
      .catch(error => { if (!controller.signal.aborted) setLinesError(error); });
    return () => controller.abort();
  }, [documentId, queryKey, refresh]);

  // Several people may count at once: an open draft refreshes itself, and a queued
  // completion is followed until the worker is done.
  useEffect(() => {
    if (!draft) return undefined;
    const timer = setInterval(() => {
      if (globalThis.document?.visibilityState !== 'hidden') setRefresh(value => value + 1);
    }, pending ? PENDING_POLL_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [draft, pending]);

  const reload = () => setRefresh(value => value + 1);
  // A counter removes only their own mistaken lines; whoever may adjust stock removes any.
  const mayRemove = line => canManage || (user?.id != null && line.counted_by === user.id);
  const run = async (name, work) => {
    if (busy) return;
    setBusy(name);
    try { await work(); } catch (error) { toast.error(error.message || 'Amal bajarilmadi.'); } finally { setBusy(''); }
  };

  /** One count, sent again with the same key if the answer was lost, so it is never added twice. */
  const sendCount = async body => {
    const keyed = { ...body, idempotency_key: newOperationKey() };
    try {
      return await stocktakesApi.count(documentId, keyed);
    } catch (error) {
      if (error.status) throw error;
      await delay(800);
      return stocktakesApi.count(documentId, keyed);
    }
  };

  const onPick = async variant => {
    if (!countable) return;
    try {
      const line = await sendCount({ product_variant_id: variant.id, quantity: '1', mode: 'add' });
      setLastCounted(line);
      if (page !== 1 && ordering === 'recent') setPage(1);
      reload();
    } catch (error) {
      toast.error(error.status ? error.message : 'Tarmoq xatosi: oxirgi sanoq yozilmagan bo‘lishi mumkin. Ro‘yxatni tekshiring.');
    }
  };

  const onSet = async (line, text) => {
    const parsed = parseCount(text, line.unit);
    if (parsed.error) { toast.error(`${line.product_name}: ${parsed.error}`); return false; }
    try {
      const saved = await sendCount({ product_variant_id: line.product_variant, quantity: parsed.value, mode: 'set' });
      setLastCounted(saved);
      reload();
      return true;
    } catch (error) { toast.error(error.message); return false; }
  };

  const onRemove = line => run('remove', async () => {
    const accepted = await confirm({
      title: 'Sanoqdan olib tashlash',
      message: `“${line.product_name}” sanalmagan holatga qaytadi. Topilmagan tovar uchun 0 yozing, olib tashlamang.`,
      confirmText: 'Olib tashlash',
      cancelText: 'Orqaga',
      type: 'warning',
    });
    if (!accepted) return;
    await stocktakesApi.removeCount(documentId, line.id);
    reload();
  });

  const onComplete = () => run('complete', async () => {
    const summary = document.stocktake || {};
    const corrections = (summary.shortage_lines || 0) + (summary.surplus_lines || 0);
    const parts = [
      `${summary.counted_lines ?? 0} ta tovar sanaldi: ${summary.shortage_lines ?? 0} ta kamomad, ${summary.surplus_lines ?? 0} ta ortiqcha.`,
      summary.uncounted_lines ? `Sanalmagan ${summary.uncounted_lines} ta tovarning qoldig‘i o‘zgarmaydi (ularni “Sanalmagan” oynasida 0 deb yozish mumkin).` : '',
      summary.changed_lines ? `${summary.changed_lines} ta tovarning qoldig‘i sanalgandan keyin o‘zgargan: farq sanalgan paytdagi qoldiqdan olinadi.` : '',
      corrections > SYNC_COMPLETE_LIMIT
        ? `Farqlar ko‘p (${corrections} ta): yakunlash fonda taxminan ${completionMinutes(corrections)} daqiqa davom etadi va shu vaqtda ombor amallari (sotuv ham) kutib turadi. Buni do‘kon yopiq paytda bajaring.`
        : '',
      'Yakunlangach qoldiqlar tuzatiladi va hujjat o‘zgarmaydi.',
    ];
    const accepted = await confirm({
      title: 'Inventarizatsiyani yakunlash',
      message: parts.filter(Boolean).join(' '),
      confirmText: 'Yakunlash',
      cancelText: 'Orqaga',
      type: 'warning',
    });
    if (!accepted) return;
    completionKey.current ||= newOperationKey();
    const data = await documentsApi.complete(documentId, completionKey.current);
    completionKey.current = null;
    setDocument(data);
    if (data.status === 'completed') toast.success(`${data.display_number} yakunlandi. Qoldiqlar tuzatildi.`);
    else toast.info('Yakunlash fonda davom etmoqda. Sahifa o‘zi yangilanadi.');
    reload();
  });

  const onCancel = () => run('cancel', async () => {
    const data = await documentsApi.cancel(documentId, cancelReason.trim());
    setCancelOpen(false);
    setCancelReason('');
    setDocument(data);
    toast.success('Inventarizatsiya bekor qilindi. Qoldiqlar o‘zgarmadi.');
  });

  const onExcel = () => run('excel', async () => {
    const blob = await documentsApi.exportExcel(documentId);
    downloadFile(blob, `ilbi-${document.display_number}.xlsx`);
  });

  const onTemplate = () => run('template', async () => {
    const blob = await stocktakesApi.template(documentId);
    downloadFile(blob, `ilbi-${document.display_number}-sanash.xlsx`);
  });

  // The act lists every counted product, so it reads them all in one page, renders the
  // sheet at once and copies it into the print frame.
  const onPrint = () => run('print', async () => {
    const all = await stocktakesApi.counts(documentId, { page: 1, page_size: 5000, ordering: 'name' });
    flushSync(() => setPrintLines(all.results || []));
    printInvoiceA4(PRINT_ID, `ILBI ${document.display_number}`);
    setPrintLines(null);
  });

  if (loadError) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24, display: 'grid', gap: 12 }}>
        <strong>Inventarizatsiyani ochib bo‘lmadi</strong>
        <span>{loadError.message}</span>
        <Link to="/inventory/stocktakes" className="btn btn-secondary" style={{ justifySelf: 'start' }}>Ro‘yxatga qaytish</Link>
      </div>
    );
  }
  if (!document) return <div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><IlbiLoader size={56} /></div>;

  const rows = lines?.results || [];
  const total = lines?.count || 0;
  const columns = 5 + (seeStock ? 3 : 0) + (countable ? 1 : 0);
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="stocktake-editor">
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/inventory/stocktakes')} aria-label="Inventarizatsiyalar ro‘yxatiga qaytish">
            <ArrowLeft size={16} />
          </button>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 20 }}>Inventarizatsiya {document.display_number}</h2>
            <small style={{ color: 'var(--text-muted)' }} data-testid="stocktake-meta">
              {scopeText(document)} · Tuzdi: {document.created_by_name} · {formatDateTime(document.created_at)}
              {document.completed_at ? ` · Yakunladi: ${document.completed_by_name} · ${formatDateTime(document.completed_at)}` : ''}
            </small>
          </div>
          <StatusBadge status={document.status} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={reload} aria-label="Yangilash"><RefreshCw size={16} /></button>
          {seeStock && <button type="button" className="btn btn-secondary" onClick={onPrint} disabled={busy === 'print'}><Printer size={16} /> Dalolatnoma (A4)</button>}
          {seeStock && <button type="button" className="btn btn-secondary" onClick={onExcel} disabled={busy === 'excel'}><FileSpreadsheet size={16} /> Excel</button>}
          {countable && !canManage && <button type="button" className="btn btn-secondary" onClick={onTemplate} disabled={busy === 'template'}><FileSpreadsheet size={16} /> Sanash shabloni</button>}
          {countable && canManage && <button type="button" className="btn btn-secondary" onClick={() => setImportOpen(true)}><Upload size={16} /> Fayldan yuklash</button>}
          {countable && <button type="button" className="btn btn-secondary" onClick={() => setUncountedOpen(true)}><ListChecks size={16} /> Sanalmaganlar</button>}
          {draft && canManage && !pending && (
            <button type="button" className="btn btn-secondary" onClick={() => setCancelOpen(true)} disabled={Boolean(busy)}><XCircle size={16} /> Bekor qilish</button>
          )}
          {draft && canManage && seeStock && !pending && (
            <button type="button" className="btn btn-primary" onClick={onComplete} disabled={Boolean(busy) || !document.stocktake?.counted_lines}>
              <CheckCircle2 size={16} /> {busy === 'complete' ? 'Yakunlanmoqda…' : 'Yakunlash'}
            </button>
          )}
        </div>
      </div>

      {pending && (
        <div className="glass-card" role="status" data-testid="stocktake-pending" style={{ padding: 14, display: 'flex', gap: 10, alignItems: 'center' }}>
          <IlbiLoader size={28} inline />
          <span>Yakunlanmoqda: qoldiqlar fonda tuzatilmoqda. Tugaguncha hujjat o‘zgarmaydi; sahifa o‘zi yangilanadi.</span>
        </div>
      )}
      {draft && !pending && document.completion_error && (
        <div className="glass-card" role="alert" data-testid="stocktake-completion-error" style={{ padding: 14, color: '#b91c1c', display: 'flex', gap: 8 }}>
          <AlertTriangle size={18} aria-hidden="true" />
          <span>Oldingi yakunlash bajarilmadi: {document.completion_error}</span>
        </div>
      )}
      {document.status === 'cancelled' && (
        <div className="glass-card" role="status" style={{ padding: 14 }}>
          Bu inventarizatsiya bekor qilingan{document.cancel_reason ? `: ${document.cancel_reason}` : '.'} Qoldiqlarga ta’sir qilmagan.
        </div>
      )}
      {document.note && <div className="glass-card" style={{ padding: '10px 14px' }}>Izoh: {document.note}</div>}

      {seeStock && (
        <Summary
          document={document}
          showCost={showCost}
          onUncounted={() => setUncountedOpen(true)}
          onChanged={() => { setDifference('changed'); setPage(1); }}
        />
      )}

      {countable && (
        <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Skanerlang yoki nomini yozing: har skaner sanoqqa 1 qo‘shadi; aniq sonni jadvalda yozing.</span>
          <div data-testid="stocktake-scan"><VariantSearchBox onPick={onPick} autoFocus showStock={seeStock} /></div>
          {lastCounted && (
            <span role="status" data-testid="stocktake-last" style={{ color: 'var(--text-secondary)' }}>
              Oxirgi: <strong>{lastCounted.product_name}{lastCounted.variant_name ? ` / ${lastCounted.variant_name}` : ''}</strong> — {quantityText(lastCounted.quantity, lastCounted.unit)} sanaldi
            </span>
          )}
          {!seeStock && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Tizimdagi qoldiq sizga ko‘rsatilmaydi: faqat topganingizni sanang.</span>}
        </div>
      )}

      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
          <div style={{ position: 'relative' }}>
            <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input className="input-field" style={{ paddingLeft: 36, width: '100%' }} value={search} aria-label="Sanalganlardan qidirish"
              placeholder="Nomi, SKU yoki shtrix-kod" onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </div>
          {seeStock && <CustomSelect value={difference} onChange={value => { setDifference(String(value)); setPage(1); }} options={DIFFERENCE_FILTERS} fullWidth />}
          <CustomSelect value={ordering} onChange={value => { setOrdering(String(value)); setPage(1); }} options={ORDERINGS} fullWidth />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={mine} onChange={event => { setMine(event.target.checked); setPage(1); }} />
            <span>Faqat men sanaganlar</span>
          </label>
        </div>
        {linesError && <div role="alert">{linesError.message}</div>}
        <div className="table-responsive">
          <table className="data-table" data-testid="stocktake-lines">
            <thead>
              <tr>
                <th>№</th>
                <th>Tovar</th>
                {seeStock && <th>Kutilgan</th>}
                <th>Sanalgan</th>
                {seeStock && <th>Farq</th>}
                {seeStock && <th>{showCost ? 'Farq (asl narxda)' : 'Farq (sotuv narxi)'}</th>}
                <th>Birlik</th>
                <th>Sanadi</th>
                {countable && <th aria-label="Amallar" />}
              </tr>
            </thead>
            <tbody>
              {!lines && !linesError && <tr><td colSpan={columns} style={{ textAlign: 'center', padding: 24 }}><IlbiLoader size={36} inline /></td></tr>}
              {lines && !rows.length && (
                <tr><td colSpan={columns} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                  {settledSearch || difference !== 'all' || mine ? 'Bu saralashda sanalgan tovar yo‘q.' : 'Hali hech narsa sanalmagan. Skanerlashni boshlang.'}
                </td></tr>
              )}
              {rows.map(line => {
                const tone = differenceTone(line.difference);
                const value = showCost ? line.difference_cost : line.difference_sale;
                return (
                  <tr key={line.id} data-line={line.product_variant}>
                    <td>{line.position}</td>
                    <td style={{ minWidth: 200 }}>
                      <strong>{line.product_name}</strong>{line.variant_name ? ` / ${line.variant_name}` : ''}
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{[line.sku, line.barcode, line.category_name].filter(Boolean).join(' · ')}</div>
                      {line.note && <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{line.note}</div>}
                    </td>
                    {seeStock && <td style={{ whiteSpace: 'nowrap' }}>{quantityText(line.expected_quantity)}</td>}
                    <td><CountCell key={`${line.id}:${line.quantity}`} line={line} editable={countable} onSet={onSet} /></td>
                    {seeStock && (
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 700, color: TONE_COLORS[tone] }} data-testid="stocktake-difference">
                        {differenceText(line.difference)}
                        {line.stock_changed && (
                          <span title={`Sanalgandan keyin tizimdagi qoldiq ${quantityText(line.stock_quantity)} bo‘ldi`}
                            style={{ marginLeft: 6, fontSize: 11, fontWeight: 600, color: '#b45309' }}>
                            · o‘zgargan
                          </span>
                        )}
                      </td>
                    )}
                    {seeStock && <td style={{ whiteSpace: 'nowrap', color: TONE_COLORS[tone] }}>{tone === 'equal' || value == null ? '—' : moneyMapText({ [line.currency]: value })}</td>}
                    <td>{line.unit}</td>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{line.counted_by_name}<div style={{ color: 'var(--text-muted)' }}>{formatDateTime(line.counted_at)}</div></td>
                    {countable && (
                      <td>
                        {mayRemove(line) && (
                          <button type="button" className="btn btn-secondary" style={{ padding: '6px 8px' }} onClick={() => onRemove(line)}
                            aria-label={`${line.product_name}: sanoqdan olib tashlash`}>
                            <Trash2 size={15} />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {total > PAGE_SIZE && <Pagination currentPage={page} totalItems={total} pageSize={PAGE_SIZE} onPageChange={setPage} />}
      </div>

      {countable && (
        <UncountedModal isOpen={uncountedOpen} onClose={() => setUncountedOpen(false)} document={document}
          showStock={seeStock} canManage={canManage} onChanged={reload} />
      )}
      {countable && canManage && (
        <ImportModal isOpen={importOpen} onClose={() => setImportOpen(false)} document={document} onChanged={reload} />
      )}
      {draft && canManage && (
        <Modal isOpen={cancelOpen} onClose={() => setCancelOpen(false)} title="Inventarizatsiyani bekor qilish" maxWidth={480}>
          {cancelOpen && (
            <div style={{ display: 'grid', gap: 12 }}>
              <p style={{ margin: 0 }}>Sanoqlar saqlanib qoladi, lekin qoldiqlar o‘zgarmaydi va hujjatni qayta ochib bo‘lmaydi.</p>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Sabab (ixtiyoriy)</span>
                <textarea className="input-field" rows={3} maxLength={2000} value={cancelReason} onChange={event => setCancelReason(event.target.value)} />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setCancelOpen(false)}>Orqaga</button>
                <button type="button" className="btn btn-danger" onClick={onCancel} disabled={busy === 'cancel'}>Bekor qilish</button>
              </div>
            </div>
          )}
        </Modal>
      )}
      {seeStock && printLines && (
        <StocktakePrintSheet id={PRINT_ID} document={document} lines={printLines} shopName={activeTenant?.name || ''} showCost={showCost} />
      )}
    </div>
  );
}
