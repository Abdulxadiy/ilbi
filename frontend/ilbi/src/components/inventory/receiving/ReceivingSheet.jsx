import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Barcode, ChevronDown, FileDown, FileSpreadsheet, FileUp, FolderOpen, Pencil, Plus, Printer, Save, Settings, Trash2, Wallet, X, XCircle,
} from 'lucide-react';
import { documentsApi, inventoryApi, suppliersApi } from '../../../api/client';
import { useAuth } from '../../../hooks/useAuth';
import { useConfirm } from '../../../context/ConfirmContext';
import { useTenant } from '../../../context/TenantContext';
import { useToast } from '../../../context/ToastContext';
import { localStore } from '../../../utils/brandStorage.js';
import { downloadFile } from '../../../utils/downloadFile';
import { formatDateTime, formatNumber } from '../../../utils/displayFormat';
import { packQuantity } from '../../../utils/variantCard';
import { ROUNDING, WHOLESALE2_PERMISSION } from '../../../utils/prices';
import CustomSelect from '../../common/CustomSelect';
import IlbiLoader from '../../common/IlbiLoader';
import Modal from '../../common/Modal';
import PriceInput from '../../common/PriceInput';
import ProductLabelsModal from '../../common/ProductLabelsModal';
import VariantCardModal from '../../common/VariantCardModal';
import { SupplierQuickAdd } from '../documents/DocumentEditor';
import VariantSearchBox from '../documents/VariantSearchBox';
import {
  STATUSES, addVariant, decimalInput, editorSnapshot, editorTotals, isPlainLineOf, labelLinesOf, lineCostTotal, lineFromServer,
  linePayload, lineProblems, totalsText,
} from '../documents/documentModel';
import { usePermission } from '../documents/usePermission';
import SupplierPaymentModal from '../suppliers/SupplierPaymentModal';
import SupplierTermsPanel, { SupplierTermsSummary } from '../suppliers/SupplierTermsPanel';
import { paymentBadge } from '../suppliers/supplierMoney';
import { EMPTY_TERMS, termsFromServer, termsLabel, termsPayload, termsProblem, termsSentence } from '../suppliers/supplierTerms';
import ColumnSettingsModal from './ColumnSettingsModal';
import ProductModal from './ProductModal';
import {
  RECEIVING_PATH, SHEET_PRICES, columnChoicesFor, columnsStorageKey, effectivePrice, lineFromImport, marginOf, markupOf, percentText,
  quantityTotal, readColumns, receivingPath, savedSheetLine, selectionState, sheetLineFromVariant, withRules, withTypedMarkup,
  withTypedPrice,
} from './receivingModel';
import './receiving.css';

const EMPTY_HEADER = { supplierId: '', invoiceNumber: '', invoiceDate: '', paymentDueOn: '', note: '', ...EMPTY_TERMS };
const EMPTY_RULES = { min: '', partner: '', sale: '', step: '0' };

function newKey() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function headerFromServer(document) {
  return {
    supplierId: document.supplier ? String(document.supplier) : '',
    invoiceNumber: document.invoice_number || '',
    invoiceDate: document.invoice_date || '',
    paymentDueOn: document.payment_due_on || '',
    note: document.note || '',
    ...termsFromServer(document),
  };
}

function productLabel(line) {
  return `${line.productName}${line.variantName && line.variantName !== 'Standart' ? ` / ${line.variantName}` : ''}`;
}

/** «Amallar»: the sheet's less frequent actions in one menu, like the till's. */
function ActionsMenu({ items }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (!boxRef.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <div className="receiving-menu" ref={boxRef}>
      <button type="button" className="btn btn-primary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        Amallar <ChevronDown size={16} />
      </button>
      {open && (
        <ul className="receiving-menu-list" role="menu">
          {shown.map((item, index) => (item === '-' ? <li key={`separator-${index}`} role="separator"><hr /></li> : (
            <li key={item.label} role="none">
              <button type="button" role="menuitem" disabled={item.disabled} onClick={() => { setOpen(false); item.onClick(); }}>
                {item.icon} {item.label}
              </button>
            </li>
          )))}
        </ul>
      )}
    </div>
  );
}

/**
 * «Tovar qabul qilish»: a delivery typed or scanned into one table and saved as an intake
 * document. Purchase price, ustama, marja and sums need «Asl narxni ko‘rish»; new prices need
 * «Mahsulotni tahrirlash»; Ulgurji 2 needs its own right and is never shown without it.
 */
export default function ReceivingSheet({ documentId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const confirm = useConfirm();
  const can = usePermission();
  const { user } = useAuth();
  const { activeTenant } = useTenant();
  const [document, setDocument] = useState(null);
  const [header, setHeader] = useState(EMPTY_HEADER);
  const [lines, setLines] = useState([]);
  const [saved, setSaved] = useState(() => editorSnapshot(EMPTY_HEADER, [], 'intake'));
  const [loading, setLoading] = useState(Boolean(documentId));
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState('');
  const [problemKeys, setProblemKeys] = useState(new Set());
  const [fileProblems, setFileProblems] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [suppliers, setSuppliers] = useState([]);
  const [rules, setRules] = useState(EMPTY_RULES);
  const [modal, setModal] = useState('');
  const [cardVariant, setCardVariant] = useState(null);
  const [editingLine, setEditingLine] = useState(null);
  const [labelLines, setLabelLines] = useState(null);
  const [payingSupplier, setPayingSupplier] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const completionKey = useRef(null);
  const createdId = useRef(null);
  const quantityRefs = useRef({});
  const pendingFocus = useRef(null);
  const searchRef = useRef(null);
  const fileRef = useRef(null);

  const showCost = can('catalog.view_cost_price');
  const showSupplier = can('inventory.view_supplier');
  const canPrice = can('catalog.change_product');
  const wholesale2 = can(WHOLESALE2_PERMISSION);
  const canAddProduct = can('catalog.add_product');
  const canPay = showCost && showSupplier && can('inventory.pay_supplier');
  const canCash = can('cashbox.record_expense');
  const editable = (!document || document.status === 'draft') && can('inventory.add_stock_intake');
  const pricesEditable = editable && canPrice;

  const storageKey = columnsStorageKey(user?.id, activeTenant?.id);
  // The ⚙ choice of each person and shop; another shop opened here reads its own.
  const [chosenColumns, setChosenColumns] = useState({});
  const columns = chosenColumns[storageKey] || readColumns(localStore.getItem(storageKey));
  const saveColumns = next => {
    setChosenColumns(current => ({ ...current, [storageKey]: next }));
    localStore.setItem(storageKey, JSON.stringify(next));
  };
  const choices = columnChoicesFor({ cost: showCost, wholesale2 });
  // A column is shown when the person may see it and has it turned on.
  const shows = key => choices.some(choice => choice.key === key) && Boolean(columns[key]);
  const priceColumns = SHEET_PRICES.filter(({ field, secret }) => (secret ? wholesale2 && shows(field) : field === 'price_recommended' || shows(field)));

  const applyDocument = useCallback((data, showWholesale2) => {
    const nextHeader = headerFromServer(data);
    const nextLines = data.lines.map(raw => savedSheetLine(lineFromServer(raw), raw, { wholesale2: showWholesale2 }));
    setDocument(data);
    setHeader(nextHeader);
    setLines(nextLines);
    setSaved(editorSnapshot(nextHeader, nextLines, 'intake'));
    setProblemKeys(new Set());
    setSelected(new Set());
  }, []);

  useEffect(() => {
    if (!documentId || documentId === createdId.current) return undefined;
    const controller = new AbortController();
    setLoading(true);
    documentsApi.get(documentId, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        // Only an intake is a delivery; other documents open in their own editor.
        if (data.kind !== 'intake') { navigate(`/inventory/documents/${data.id}`, { replace: true }); return; }
        applyDocument(data, wholesale2);
      })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [documentId, applyDocument, activeTenant?.id, navigate, wholesale2]);

  useEffect(() => {
    if (!showSupplier) return undefined;
    const controller = new AbortController();
    suppliersApi.list({ active: 'true' }, { signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setSuppliers(Array.isArray(rows) ? rows : rows.results || []); })
      .catch(() => {});
    return () => controller.abort();
    // Read again after a save or a payment: the cards carry each supplier's balance.
  }, [showSupplier, activeTenant?.id, document?.status, document?.payment_status]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const line = lines.find(item => item.key === target.key) || lines.find(item => isPlainLineOf(item, target.variantId));
    const input = line && quantityRefs.current[line.key];
    if (input) { input.focus(); input.select?.(); }
  }, [lines]);

  const dirty = editorSnapshot(header, lines, 'intake') !== saved;
  useEffect(() => {
    if (!dirty || !editable) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, editable]);

  const totals = useMemo(() => editorTotals(lines, 'intake'), [lines]);
  const pieces = useMemo(() => quantityTotal(lines), [lines]);
  const selection = selectionState(lines, selected);

  const clearProblem = key => setProblemKeys(current => {
    if (!current.has(key)) return current;
    const next = new Set(current);
    next.delete(key);
    return next;
  });
  const changeLine = (key, change) => {
    setLines(current => current.map(line => (line.key === key ? change(line) : line)));
    clearProblem(key);
  };
  const updateLine = (key, field, value) => changeLine(key, line => ({ ...line, [field]: value }));
  // A new purchase price moves every price the header's rules still fill.
  const updateCost = (key, value) => changeLine(key, line => withRules({ ...line, costPrice: value, markupText: null }, rules, { wholesale2 }));
  const updateRules = next => {
    setRules(next);
    setLines(current => current.map(line => withRules(line, next, { wholesale2 })));
  };

  const pickVariant = (variant, { scanned = false } = {}) => {
    const fresh = withRules(sheetLineFromVariant(variant, { wholesale2 }), rules, { wholesale2 });
    setLines(current => addVariant(current, variant, 'intake', fresh).lines);
    if (!scanned) pendingFocus.current = { key: fresh.key, variantId: variant.id };
    if (!showCost || lines.some(line => isPlainLineOf(line, variant.id))) return;
    // The search result has no purchase price; the stock card has the last one.
    inventoryApi.getStockDetail(variant.id)
      .then(stock => {
        if (stock?.last_cost_price == null || stock.last_cost_price === '') return;
        setLines(current => current.map(line => (line.key === fresh.key && line.costPrice === ''
          ? withRules({ ...line, costPrice: String(Number(stock.last_cost_price)) }, rules, { wholesale2 }) : line)));
      })
      .catch(() => {});
  };

  // Enter moves along the row like a spreadsheet; after the row's last box, back to the search.
  const onCellKey = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const cells = [...(event.currentTarget.closest('tr')?.querySelectorAll('input[data-cell]:not(:disabled)') || [])];
    const next = cells[cells.indexOf(event.currentTarget) + 1];
    if (next) { next.focus(); next.select?.(); } else searchRef.current?.focus();
  };

  const payload = () => {
    const body = {
      invoice_number: header.invoiceNumber.trim(),
      invoice_date: header.invoiceDate || null,
      note: header.note.trim(),
      lines: lines.map(line => linePayload(line, 'intake', { prices: canPrice })),
    };
    if (showSupplier) {
      body.supplier_id = header.supplierId ? Number(header.supplierId) : null;
      Object.assign(body, termsPayload(header, { canPay }));
    }
    return body;
  };

  const report = problems => {
    setProblemKeys(new Set(problems.map(problem => problem.key).filter(Boolean)));
    toast.error(problems[0].message);
  };

  const save = async ({ quiet = false } = {}) => {
    const problems = lineProblems(lines, 'intake');
    if (problems.length) { report(problems); return null; }
    const moneyProblem = termsProblem(header, totals.cost, { canPay, canCash });
    if (moneyProblem) { toast.error(moneyProblem); return null; }
    const data = document
      ? await documentsApi.update(document.id, payload())
      : await documentsApi.create({ ...payload(), kind: 'intake', idempotency_key: newKey() });
    applyDocument(data, wholesale2);
    if (!document) {
      createdId.current = data.id;
      navigate(receivingPath(data.id), { replace: true, state: { pageKey: location.state?.pageKey || location.pathname } });
    }
    if (!quiet) toast.success('Qoralama saqlandi. Ombor qoldig‘i hali o‘zgarmadi.');
    return data;
  };

  const run = async (name, work) => {
    if (busy) return;
    setBusy(name);
    try { await work(); } catch (error) { toast.error(error.message || 'Amal bajarilmadi.'); } finally { setBusy(''); }
  };

  // «Saqlash»: the delivery goes into stock in one step and its new prices are set.
  const complete = async () => {
    const problems = lineProblems(lines, 'intake', { completing: true });
    if (problems.length) { report(problems); return null; }
    const moneyProblem = termsProblem(header, totals.cost, { canPay, canCash, completing: true });
    if (moneyProblem) { toast.error(moneyProblem); return null; }
    const priced = lines.filter(line => SHEET_PRICES.some(({ field }) => (line.newPrices?.[field] ?? '') !== '')).length;
    const accepted = await confirm({
      title: 'Qabulni saqlash',
      message: `${lines.length} ta tovar omborga kirim qilinadi${priced && canPrice ? `, ${priced} tasining narxi yangilanadi` : ''}. `
        + (showSupplier && showCost ? `${termsSentence(header, totals.cost)} ` : '')
        + 'Saqlangan qabul o‘zgarmaydi; xato bo‘lsa, qaytarish yoki hisobdan chiqarish hujjati bilan tuzatiladi.',
      confirmText: 'Saqlash',
      cancelText: 'Orqaga',
      type: 'warning',
    });
    if (!accepted) return null;
    let current = document;
    if (!current || dirty) current = await save({ quiet: true });
    if (!current) return null;
    completionKey.current ||= newKey();
    const data = await documentsApi.complete(current.id, completionKey.current);
    completionKey.current = null;
    applyDocument(data, wholesale2);
    toast.success(`${data.display_number} saqlandi. Tovarlar omborga kirim qilindi.`);
    return data;
  };
  const onComplete = () => run('complete', complete);

  // «To‘lov kiritish»: a later payment of a saved delivery that was taken on credit.
  const onPay = () => run('pay', async () => {
    setPayingSupplier(await suppliersApi.get(document.supplier));
  });

  const onPaid = () => {
    setPayingSupplier(null);
    documentsApi.get(document.id).then(data => applyDocument(data, wholesale2)).catch(error => toast.error(error.message));
  };

  const onTemplate = () => run('template', async () => {
    downloadFile(await documentsApi.intakeTemplate(), 'ilbi-tovar-qabul-shablon.xlsx');
  });

  const onFile = event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    run('import', async () => {
      setFileProblems(null);
      try {
        const data = await documentsApi.intakeImport(file);
        const imported = (data.lines || []).map(item => withRules(lineFromImport(item, { wholesale2 }), rules, { wholesale2 }));
        setLines(current => [...current, ...imported]);
        toast.success(`Fayldan ${imported.length} ta qator qo‘shildi. Tekshirib, «Saqlash»ni bosing.`);
      } catch (error) {
        if (Array.isArray(error.data?.rows) && error.data.rows.length) setFileProblems({ title: error.data.detail || error.message, rows: error.data.rows });
        throw error;
      }
    });
  };

  const onCancelDraft = () => run('cancel', async () => {
    const data = await documentsApi.cancel(document.id, cancelReason.trim());
    setModal('');
    setCancelReason('');
    applyDocument(data, wholesale2);
    toast.success('Qoralama bekor qilindi. Ombor qoldig‘i o‘zgarmadi.');
  });

  const leave = async target => {
    if (dirty && editable && !(await confirm({
      title: 'Saqlanmagan o‘zgarishlar',
      message: 'Qabuldagi o‘zgarishlar saqlanmagan. Chiqib ketilsinmi?',
      confirmText: 'Chiqish',
      cancelText: 'Qolish',
      type: 'warning',
    }))) return;
    navigate(target);
  };

  const removeSelected = async () => {
    if (!selection.count) return;
    const accepted = selection.count === 1 || await confirm({
      title: 'Qatorlarni olib tashlash',
      message: `${selection.count} ta qator qabuldan olib tashlansinmi?`,
      confirmText: 'Olib tashlash',
      cancelText: 'Orqaga',
      type: 'warning',
    });
    if (!accepted) return;
    setLines(current => current.filter(line => !selected.has(line.key)));
    setSelected(new Set());
  };
  const removeLine = key => {
    setLines(current => current.filter(item => item.key !== key));
    setSelected(current => { if (!current.has(key)) return current; const next = new Set(current); next.delete(key); return next; });
  };
  const toggleAll = () => setSelected(selection.all ? new Set() : new Set(lines.map(line => line.key)));
  const toggleOne = key => setSelected(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  if (loading) return <div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><IlbiLoader size={56} /></div>;
  if (loadError) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24, display: 'grid', gap: 12 }}>
        <strong>Qabulni ochib bo‘lmadi</strong>
        <span>{loadError.message}</span>
        <Link to={RECEIVING_PATH} className="btn btn-secondary" style={{ justifySelf: 'start' }}>Ro‘yxatga qaytish</Link>
      </div>
    );
  }
  if (!document && !can('inventory.add_stock_intake')) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24, display: 'grid', gap: 12 }}>
        <span>Tovar qabul qilish uchun «Kirim qilish» ruxsati kerak. Do‘kon egasidan so‘rang.</span>
        <Link to={RECEIVING_PATH} className="btn btn-secondary" style={{ justifySelf: 'start' }}>Ro‘yxatga qaytish</Link>
      </div>
    );
  }

  const status = STATUSES[document?.status || 'draft'];
  const badge = document?.status === 'completed' ? paymentBadge(document) : null;
  const supplierOptions = [
    { value: '', label: 'Ta’minotchisiz' },
    ...suppliers.map(supplier => ({ value: String(supplier.id), label: supplier.tax_id ? `${supplier.name} · STIR ${supplier.tax_id}` : supplier.name })),
  ];
  if (header.supplierId && !suppliers.some(supplier => String(supplier.id) === header.supplierId) && document?.supplier_name) {
    supplierOptions.push({ value: header.supplierId, label: document.supplier_name });
  }
  const currentSupplier = suppliers.find(supplier => String(supplier.id) === header.supplierId);
  const steps = (ROUNDING.UZS).map(option => ({ value: option.value, label: option.value === '0' ? option.label : `${option.label}, yuqoriga` }));
  const showStock = editable;
  const columnCount = 20;

  const priceCell = (line, field, label) => {
    const current = line.currentPrices?.[field];
    const typed = line.newPrices?.[field] ?? '';
    if (!pricesEditable) {
      const shown = typed !== '' ? typed : current;
      return <td key={field} className="number">{shown != null && shown !== '' && Number(shown) > 0 ? formatNumber(shown) : '—'}</td>;
    }
    return (
      <td key={field}>
        <PriceInput className="input-field receiving-cell" value={typed} data-cell={field} data-edited={typed !== '' || undefined}
          placeholder={current != null && current !== '' && Number(current) > 0 ? formatNumber(current) : ''}
          title={current != null && Number(current) > 0 ? `Hozirgi narx: ${formatNumber(current)}` : 'Hozir narx yo‘q'}
          aria-label={`${productLabel(line)}: ${label.toLowerCase()}`}
          onChange={(event, clean) => changeLine(line.key, item => withTypedPrice(item, field, clean ?? event.target.value))}
          onKeyDown={onCellKey} />
      </td>
    );
  };

  return (
    <div className="receiving-page" data-testid="receiving-sheet">
      <div className="receiving-topbar">
        <div className="receiving-title">
          <h2>Tovar qabul qilish</h2>
          <span className="receiving-crumb">» {document ? document.display_number : 'Yangi qabul'}</span>
          <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: status.color, background: status.background }}>
            {status.label}
          </span>
          {document && (
            <small style={{ color: 'var(--text-muted)' }}>
              {document.created_by_name} · {formatDateTime(document.completed_at || document.created_at)}
            </small>
          )}
        </div>
        <ActionsMenu items={[
          editable && { label: 'Qoralama sifatida saqlash', icon: <Save size={16} />, disabled: Boolean(busy) || !lines.length || (document && !dirty), onClick: () => run('save', () => save()) },
          editable && { label: 'Excel shablonni yuklab olish', icon: <FileDown size={16} />, disabled: Boolean(busy), onClick: onTemplate },
          editable && { label: 'Fayldan yuklash (Excel yoki CSV)', icon: <FileUp size={16} />, disabled: Boolean(busy), onClick: () => fileRef.current?.click() },
          lines.length > 0 && { label: 'Yorliqlar chop etish', icon: <Barcode size={16} />, onClick: () => setLabelLines(labelLinesOf(lines)) },
          document && { label: 'Hujjatni ochish (chop etish, Excel)', icon: <Printer size={16} />, onClick: () => leave(`/inventory/documents/${document.id}`) },
          document && { label: 'Excel', icon: <FileSpreadsheet size={16} />, onClick: () => run('excel', async () => downloadFile(await documentsApi.exportExcel(document.id), `ilbi-${document.display_number}.xlsx`)) },
          editable && document && '-',
          editable && document && { label: 'Qoralamani bekor qilish', icon: <XCircle size={16} />, onClick: () => setModal('cancel') },
        ]} />
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={onFile} aria-label="Qabul fayli" />
      </div>

      {document?.status === 'cancelled' && (
        <div className="glass-card" role="status" style={{ padding: 14 }}>
          Bu qoralama bekor qilingan{document.cancel_reason ? `: ${document.cancel_reason}` : '.'} Ombor qoldig‘iga ta’sir qilmagan.
        </div>
      )}

      <section className="glass-card receiving-header" aria-label="Qabul ma’lumotlari">
        <div className="receiving-field">
          <span>Do‘kon</span>
          <input className="input-field" value={activeTenant?.name || ''} disabled aria-label="Do‘kon" />
        </div>
        {showSupplier && (
          <div className="receiving-field">
            <span>Ta’minotchi</span>
            {editable ? (
              <div style={{ display: 'flex', gap: 6 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <CustomSelect value={header.supplierId} onChange={value => setHeader(current => ({ ...current, supplierId: String(value || '') }))}
                    options={supplierOptions} searchable fullWidth aria-label="Ta’minotchi" />
                </div>
                {can('inventory.manage_suppliers') && (
                  <button type="button" className="receiving-icon-btn" style={{ height: 40, width: 40 }} onClick={() => setModal('supplier')}
                    title="Yangi ta’minotchi qo‘shish" aria-label="Yangi ta’minotchi qo‘shish"><Plus size={16} /></button>
                )}
              </div>
            ) : <input className="input-field" value={document?.supplier_name || 'Ta’minotchisiz'} disabled aria-label="Ta’minotchi" />}
          </div>
        )}
        <label className="receiving-field">
          <span>Faktura (nakladnoy) №</span>
          <input className="input-field" value={header.invoiceNumber} maxLength={64} disabled={!editable}
            onChange={event => setHeader(current => ({ ...current, invoiceNumber: event.target.value }))} />
        </label>
        <label className="receiving-field">
          <span>Faktura sanasi</span>
          <input className="input-field" type="date" value={header.invoiceDate} disabled={!editable}
            onChange={event => setHeader(current => ({ ...current, invoiceDate: event.target.value }))} />
        </label>
        <label className="receiving-field">
          <span>Izoh</span>
          <input className="input-field" value={header.note} maxLength={2000} disabled={!editable}
            onChange={event => setHeader(current => ({ ...current, note: event.target.value }))} />
        </label>
        {pricesEditable && showCost && (
          <>
            {wholesale2 && shows('price_min') && (
              <div className="receiving-field">
                <span>Ustama ulgurji 2</span>
                <div className="receiving-addon">
                  <input className="input-field" inputMode="decimal" value={rules.min} aria-label="Ustama ulgurji 2 foizi"
                    onChange={event => updateRules({ ...rules, min: event.target.value })} />
                  <em>%</em>
                </div>
              </div>
            )}
            {shows('price_partner') && (
              <div className="receiving-field">
                <span>Ustama ulgurji 1</span>
                <div className="receiving-addon">
                  <input className="input-field" inputMode="decimal" value={rules.partner} aria-label="Ustama ulgurji 1 foizi"
                    onChange={event => updateRules({ ...rules, partner: event.target.value })} />
                  <em>%</em>
                </div>
              </div>
            )}
            <div className="receiving-field">
              <span>Ustama sotuv</span>
              <div className="receiving-addon">
                <input className="input-field" inputMode="decimal" value={rules.sale} aria-label="Ustama sotuv foizi"
                  onChange={event => updateRules({ ...rules, sale: event.target.value })} />
                <em>%</em>
              </div>
            </div>
            <div className="receiving-field">
              <span>Yaxlitlash</span>
              <CustomSelect value={rules.step} onChange={value => updateRules({ ...rules, step: String(value) })} options={steps}
                aria-label="Yaxlitlash" fullWidth searchable={false} />
            </div>
          </>
        )}
      </section>

      {showSupplier && editable && (
        <SupplierTermsPanel header={header} supplier={currentSupplier} totals={totals.cost} canPay={canPay} canCash={canCash}
          onChange={change => setHeader(current => ({ ...current, ...change }))} />
      )}
      {showSupplier && !editable && <SupplierTermsSummary document={document} supplier={currentSupplier} showCost={showCost} />}

      {fileProblems && (
        <div className="glass-card receiving-problems" role="alert" data-testid="receiving-file-problems">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <strong>{fileProblems.title}</strong>
            <button type="button" className="receiving-icon-btn small" onClick={() => setFileProblems(null)} aria-label="Yopish"><X size={14} /></button>
          </div>
          <ul>
            {fileProblems.rows.slice(0, 12).map(row => <li key={`${row.row}-${row.message}`}>{row.row ? `${row.row}-qator: ` : ''}{row.message}</li>)}
            {fileProblems.rows.length > 12 && <li>… yana {fileProblems.rows.length - 12} ta</li>}
          </ul>
        </div>
      )}

      <section className="glass-card receiving-card">
        <div className="receiving-toolbar">
          <div>
            <span>Qatorlar: <strong style={{ color: 'var(--text-primary)' }}>{lines.length}</strong></span>
            {selection.count > 0 && <span>· belgilangan: <strong style={{ color: 'var(--text-primary)' }}>{selection.count}</strong></span>}
          </div>
          <div>
            {editable && (
              <button type="button" className="receiving-icon-btn" data-tone="danger" disabled={!selection.count} onClick={removeSelected}
                title="Belgilangan qatorlarni olib tashlash" aria-label="Belgilangan qatorlarni olib tashlash"><Trash2 size={17} /></button>
            )}
            <button type="button" className="receiving-icon-btn" onClick={() => setModal('settings')} title="Sozlamalar: ustunlar"
              aria-label="Sozlamalar: ustunlar"><Settings size={17} /></button>
          </div>
        </div>
        <div className="receiving-scroll">
          <table className="receiving-table" data-testid="receiving-lines">
            <thead>
              <tr>
                <th className="pin-check">
                  <input type="checkbox" className="receiving-check" checked={selection.all} aria-label="Hamma qatorni belgilash"
                    ref={element => { if (element) element.indeterminate = selection.some; }} onChange={toggleAll} disabled={!lines.length} />
                </th>
                <th className="left pin-name">Mahsulot nomi</th>
                <th>Shtrix-kod</th>
                {shows('sku') && <th>SKU</th>}
                {shows('article') && <th>Artikul</th>}
                {shows('mxik') && <th>MXIK</th>}
                {showStock && <th>Qoldiq</th>}
                <th>Soni</th>
                {shows('packs') && <th>Qadoq</th>}
                <th>O‘lchov birligi</th>
                {showCost && <th>Asl narx</th>}
                {priceColumns.map(({ field, label }) => <th key={field}>{label}</th>)}
                {shows('markup') && <th>Ustama, %</th>}
                {shows('margin') && <th>Marja, %</th>}
                {shows('batchCode') && <th>Partiya kodi</th>}
                {shows('expiresOn') && <th>Yaroqlilik</th>}
                {shows('note') && <th>Izoh</th>}
                {showCost && <th>Summa</th>}
                {editable && <th aria-label="Amallar" />}
              </tr>
            </thead>
            <tbody>
              {!lines.length && (
                <tr><td colSpan={columnCount} className="receiving-empty">
                  {editable ? 'Pastdagi qidiruvga tovar nomini yozing yoki shtrix-kodini skanerlang. Yangi tovar uchun «+» ni bosing.' : 'Qatorlar yo‘q.'}
                </td></tr>
              )}
              {lines.map((line, index) => {
                const cost = line.costPrice;
                const sale = effectivePrice(line, 'price_recommended');
                const markup = markupOf(sale, cost);
                const margin = marginOf(sale, cost);
                const total = lineCostTotal(line, 'intake');
                const missing = !line.quantity || !(Number(line.quantity) > 0);
                return (
                  <tr key={line.key} data-problem={problemKeys.has(line.key) || undefined}>
                    <td className="pin-check">
                      <input type="checkbox" className="receiving-check" checked={selected.has(line.key)} onChange={() => toggleOne(line.key)}
                        aria-label={`${productLabel(line)}: belgilash`} />
                    </td>
                    <td className="name pin-name">
                      {index + 1}. {productLabel(line)}
                    </td>
                    <td className="number">{line.barcode || <span className="muted">—</span>}</td>
                    {shows('sku') && <td className="number">{line.sku || '—'}</td>}
                    {shows('article') && <td>{line.article || '—'}</td>}
                    {shows('mxik') && <td className="number">{line.mxik || '—'}</td>}
                    {showStock && <td className="number">{line.stockQuantity != null ? formatNumber(line.stockQuantity, 3, 2) : '—'}</td>}
                    <td>
                      {editable ? (
                        <input ref={element => { quantityRefs.current[line.key] = element; }} data-cell="quantity"
                          className="input-field receiving-cell" inputMode="decimal" value={line.quantity} data-missing={missing || undefined}
                          aria-label={`${productLabel(line)}: soni`} aria-invalid={missing || undefined}
                          onChange={event => updateLine(line.key, 'quantity', decimalInput(event.target.value))} onKeyDown={onCellKey} />
                      ) : formatNumber(line.quantity, 3)}
                    </td>
                    {shows('packs') && (
                      <td>
                        {editable && line.pack ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <input className="input-field receiving-cell" style={{ width: 64 }} inputMode="decimal" value={line.packs} placeholder="0"
                              data-cell="packs" aria-label={`${productLabel(line)}: ${line.pack.name} soni`} onKeyDown={onCellKey}
                              onChange={event => {
                                const packs = decimalInput(event.target.value);
                                const units = packQuantity(packs, { pack_size: line.pack.size });
                                changeLine(line.key, item => ({ ...item, packs, ...(units ? { quantity: String(units) } : {}) }));
                              }} />
                            <small style={{ color: 'var(--text-muted)' }}>× {formatNumber(line.pack.size, 3)}</small>
                          </span>
                        ) : <span className="muted">—</span>}
                      </td>
                    )}
                    <td>{line.unit}</td>
                    {showCost && (
                      <td>
                        {editable ? (
                          <PriceInput className="input-field receiving-cell" value={cost} data-cell="cost"
                            placeholder={line.costHidden ? 'saqlangan' : ''} aria-label={`${productLabel(line)}: asl narx`}
                            data-missing={(cost === '' && !line.costHidden) || undefined}
                            onChange={(event, clean) => updateCost(line.key, decimalInput(clean ?? event.target.value))} onKeyDown={onCellKey} />
                        ) : (cost !== '' ? formatNumber(cost) : '—')}
                      </td>
                    )}
                    {priceColumns.map(({ field, label }) => priceCell(line, field, label))}
                    {shows('markup') && (
                      <td>
                        {pricesEditable ? (
                          <input className="input-field receiving-cell" inputMode="decimal" data-cell="markup"
                            value={line.markupText ?? (markup === null ? '' : String(markup))} disabled={cost === '' || !(Number(cost) > 0)}
                            aria-label={`${productLabel(line)}: ustama foizi`} title="Asl narxga ustama, %: yozsangiz sotuv narxi hisoblanadi"
                            onChange={event => changeLine(line.key, item => withTypedMarkup(item, event.target.value, rules.step))}
                            onBlur={() => changeLine(line.key, item => ({ ...item, markupText: null }))} onKeyDown={onCellKey} />
                        ) : percentText(markup)}
                      </td>
                    )}
                    {shows('margin') && <td className="number" data-testid="receiving-margin">{percentText(margin)}</td>}
                    {shows('batchCode') && (
                      <td>
                        {editable ? (
                          <input className="input-field receiving-cell text" maxLength={80} value={line.batchCode} data-cell="batch"
                            aria-label={`${productLabel(line)}: partiya kodi`} onKeyDown={onCellKey}
                            onChange={event => updateLine(line.key, 'batchCode', event.target.value)} />
                        ) : (line.batchCode || '—')}
                      </td>
                    )}
                    {shows('expiresOn') && (
                      <td>
                        {editable ? (
                          <input className="input-field receiving-cell text" type="date" value={line.expiresOn}
                            aria-label={`${productLabel(line)}: yaroqlilik muddati`}
                            onChange={event => updateLine(line.key, 'expiresOn', event.target.value)} />
                        ) : (line.expiresOn || '—')}
                      </td>
                    )}
                    {shows('note') && (
                      <td>
                        {editable ? (
                          <input className="input-field receiving-cell text" maxLength={255} value={line.note} data-cell="note"
                            aria-label={`${productLabel(line)}: izoh`} onKeyDown={onCellKey}
                            onChange={event => updateLine(line.key, 'note', event.target.value)} />
                        ) : (line.note || '')}
                      </td>
                    )}
                    {showCost && <td className="number">{total != null ? formatNumber(total / 100, 2, 2) : '0,00'}</td>}
                    {editable && (
                      <td>
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="receiving-icon-btn small" data-tone="ok" title="Mahsulotni tahrirlash: nomi, kategoriyasi, shtrix-kodlari"
                            aria-label={`${productLabel(line)}: tahrirlash`}
                            onClick={() => setEditingLine(line)}>
                            <Pencil size={14} />
                          </button>
                          <button type="button" className="receiving-icon-btn small" data-tone="danger" title="Qatorni olib tashlash"
                            aria-label={`${productLabel(line)} qatorini olib tashlash`}
                            onClick={() => removeLine(line.key)}>
                            <X size={14} />
                          </button>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="receiving-bottom">
          <div>
            {editable && (
              <>
                <div className="receiving-search">
                  <VariantSearchBox onPick={pickVariant} autoFocus={!documentId} dropUp ref={searchRef}
                    placeholder="Izlash: tovar nomi, SKU yoki shtrix-kod (skaner bilan ham)" />
                  {canAddProduct && (
                    <button type="button" className="receiving-add-btn" title="Yangi mahsulot yaratish" aria-label="Yangi mahsulot"
                      onClick={() => setModal('product')}>
                      <Plus size={20} />
                    </button>
                  )}
                </div>
                <p className="receiving-hint">Skanerlangan tovar darhol qo‘shiladi; qayta skanerlansa soni bittaga oshadi. Enter keyingi katakka o‘tkazadi.</p>
              </>
            )}
          </div>
          <dl className="receiving-totals" data-testid="receiving-totals">
            <div><dt>Umumiy miqdori:</dt><dd>{formatNumber(pieces, 3, 2)}</dd></div>
            {showCost && <div><dt>Qabul summasi:</dt><dd data-testid="receiving-cost-total">{totalsText(totals.cost) === '—' ? '0,00' : totalsText(totals.cost)}</dd></div>}
            <div><dt>Sotuv summasi:</dt><dd>{totalsText(totals.sale) === '—' ? '0,00' : totalsText(totals.sale)}</dd></div>
            {showCost && totals.profit && <div style={{ fontSize: 15 }}><dt style={{ fontWeight: 600 }}>Kutilgan foyda:</dt><dd>{totalsText(totals.profit)}</dd></div>}
            {showSupplier && (
              <>
                <div className="payment"><dt>To‘lov:</dt><dd data-testid="receiving-payment">{badge ? badge.label : header.supplierId ? termsLabel(header.paymentTerms) : '—'}</dd></div>
                {canPay && badge && document.payment_status !== 'paid' && (
                  <div className="payment-action">
                    <button type="button" className="receiving-pay-btn" onClick={onPay} disabled={Boolean(busy)} title="Ta’minotchiga to‘lov">
                      <Wallet size={14} /> To‘lov kiritish
                    </button>
                  </div>
                )}
              </>
            )}
          </dl>
        </div>

        <div className="receiving-actions">
          {editable ? (
            <>
              <button type="button" className="btn btn-danger" style={{ background: 'transparent', color: 'var(--accent-rose)', border: '1px solid var(--accent-rose)' }}
                onClick={() => leave(RECEIVING_PATH)}>Bekor qilish</button>
              <button type="button" className="btn btn-primary" onClick={onComplete} disabled={Boolean(busy) || !lines.length}
                data-testid="receiving-save">{busy === 'complete' ? 'Saqlanmoqda…' : 'Saqlash'}</button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => navigate(RECEIVING_PATH)}><FolderOpen size={16} /> Ro‘yxatga qaytish</button>
              {can('inventory.add_stock_intake') && <button type="button" className="btn btn-primary" onClick={() => navigate(receivingPath())}><Plus size={16} /> Yangi qabul</button>}
            </>
          )}
        </div>
      </section>

      <ColumnSettingsModal isOpen={modal === 'settings'} onClose={() => setModal('')} choices={choices} columns={columns} onChange={saveColumns} />
      <ProductModal isOpen={modal === 'product'} tenantId={activeTenant?.id} onClose={() => setModal('')}
        onCreated={variant => { setModal(''); pickVariant({ ...variant, stock_quantity: variant.stock_quantity ?? '0' }); }} />
      <ProductModal isOpen={Boolean(editingLine)} tenantId={activeTenant?.id} variantId={editingLine?.variantId} canEdit={canPrice}
        onClose={() => setEditingLine(null)}
        onSaved={variant => {
          setEditingLine(null);
          // Every row of this product shows its new name and barcode at once.
          setLines(current => current.map(line => (line.variantId === variant.id
            ? { ...line, productName: variant.product_name, barcode: variant.barcode, mxik: variant.mxik, article: variant.article }
            : line)));
        }}
        onOpenCard={() => {
          const line = editingLine;
          setEditingLine(null);
          setCardVariant({ id: line.variantId, product_name: line.productName, name: line.variantName, unit: line.unit, barcode: line.barcode });
        }} />
      <SupplierQuickAdd isOpen={modal === 'supplier'} onClose={() => setModal('')}
        onCreated={supplier => {
          setSuppliers(current => [...current, supplier].sort((a, b) => a.name.localeCompare(b.name)));
          setHeader(current => ({ ...current, supplierId: String(supplier.id) }));
          setModal('');
        }} />
      {cardVariant && (
        <VariantCardModal key={cardVariant.id} variant={cardVariant} canEdit={canPrice} onClose={() => setCardVariant(null)} />
      )}
      {labelLines && <ProductLabelsModal lines={labelLines} canGenerate={canPrice} onClose={() => setLabelLines(null)} />}
      {canPay && (
        <SupplierPaymentModal supplier={payingSupplier} document={payingSupplier ? document : null}
          onClose={() => setPayingSupplier(null)} onPaid={onPaid} />
      )}
      <Modal isOpen={modal === 'cancel'} onClose={() => setModal('')} title="Qoralamani bekor qilish" maxWidth={460}>
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0 }}>Qoralama ro‘yxatda «Bekor qilingan» bo‘lib qoladi. Ombor qoldig‘i o‘zgarmaydi.</p>
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Sabab (ixtiyoriy)</span>
            <textarea className="input-field" rows={3} maxLength={2000} value={cancelReason} onChange={event => setCancelReason(event.target.value)} />
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModal('')}>Orqaga</button>
            <button type="button" className="btn btn-danger" onClick={onCancelDraft} disabled={busy === 'cancel'}>Bekor qilish</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

