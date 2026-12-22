import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Barcode, CheckCircle2, FileSpreadsheet, Plus, Printer, Save, Trash2, Wallet, XCircle } from 'lucide-react';
import ProductLabelsModal from '../../common/ProductLabelsModal';
import { documentsApi, inventoryApi, suppliersApi } from '../../../api/client';
import { useConfirm } from '../../../context/ConfirmContext';
import { useTenant } from '../../../context/TenantContext';
import { useToast } from '../../../context/ToastContext';
import { downloadFile } from '../../../utils/downloadFile';
import { formatDate, formatDateTime, formatNumber } from '../../../utils/displayFormat';
import { packQuantity } from '../../../utils/variantCard';
import { printInvoiceA4 } from '../../common/InvoiceA4Modal';
import CustomSelect from '../../common/CustomSelect';
import IlbiLoader from '../../common/IlbiLoader';
import Modal from '../../common/Modal';
import SupplierPaymentModal from '../suppliers/SupplierPaymentModal';
import SupplierTermsPanel from '../suppliers/SupplierTermsPanel';
import { amountsText, paymentBadge, remainingTotals } from '../suppliers/supplierMoney';
import { EMPTY_TERMS, methodLabel, termsFromServer, termsLabel, termsPayload, termsProblem, termsSentence } from '../suppliers/supplierTerms';
import BundlePanel from './BundlePanel';
import DocumentPrintSheet from './DocumentPrintSheet';
import VariantSearchBox from './VariantSearchBox';
import {
  KINDS, REASONS, STATUSES, addVariant, decimalInput, documentPath, editorSnapshot, editorTotals, hasNewPrices, isBundleKind,
  isPlainLineOf, lineCostTotal, lineFromServer, lineFromVariant, linePayload, lineProblems, lineSalePrice, moneyText, totalsText,
  withLastCost,
  labelLinesOf,
} from './documentModel';
import { usePermission } from './usePermission';
import { WHOLESALE2_PERMISSION } from '../../../utils/prices';
import { ROUNDING, changeText, markupPercent, markupText, numberInput, priceFromMarkup, priceText } from '../../../utils/prices';
import '../../prices/Prices.css';

const EMPTY_HEADER = { supplierId: '', invoiceNumber: '', invoiceDate: '', paymentDueOn: '', note: '', ...EMPTY_TERMS };
const PRINT_ID = 'printable-warehouse-document';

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

function newKey() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const NEW_PRICE_LABELS = { price_recommended: 'sotuv narxi', price_min: 'ulgurji 2', price_partner: 'ulgurji 1' };

/**
 * An intake line's new sale price (F-13): typed here, set on the product when the document is
 * completed. Empty keeps the product's price; the current one is shown under the box.
 */
function NewPriceCell({ line, field, editable, showCost, onChange }) {
  const current = field === 'price_recommended' ? line.salePrice : line.currentPrices?.[field];
  const typed = line.newPrices?.[field] ?? '';
  const markup = showCost && field === 'price_recommended' ? markupPercent(lineSalePrice(line), line.costPrice) : null;
  return (
    <td style={{ whiteSpace: 'nowrap' }}>
      {editable ? (
        <input className="input-field price-input" inputMode="decimal" value={typed} data-edited={typed !== '' || undefined}
          placeholder={current != null ? formatNumber(current) : '0'}
          aria-label={`${line.productName}: yangi ${NEW_PRICE_LABELS[field]}`}
          onChange={event => onChange(decimalInput(event.target.value))} />
      ) : (
        <span>{typed !== '' ? changeText(current, typed, line.currency) : priceText(current, line.currency)}</span>
      )}
      {editable && <div className="price-was">{typed !== '' ? 'hozir ' : ''}{priceText(current, line.currency)}</div>}
      {!editable && typed !== '' && <div className="price-was">yangi narx</div>}
      {markup !== null && (
        <div className="price-markup" data-tone={markup < 0 ? 'danger' : 'ok'} title="Asl narxga nisbatan ustama">
          ustama {markupText(lineSalePrice(line), line.costPrice)}
        </div>
      )}
    </td>
  );
}

function StatusBadge({ status }) {
  const meta = STATUSES[status] || STATUSES.draft;
  return (
    <span style={{ padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: meta.color, background: meta.background }}>
      {meta.label}
    </span>
  );
}

/** A completed, cancelled or not-editable document: plain text instead of disabled inputs. */
function HeaderSummary({ document, kind, showSupplier }) {
  const rows = [];
  if (showSupplier) {
    rows.push(['Ta’minotchi', document.supplier_name
      ? `${document.supplier_name}${document.supplier_tax_id ? ` · STIR ${document.supplier_tax_id}` : ''}` : '—']);
  }
  if (kind !== 'write_off' && !KINDS[kind]?.bundle) {
    rows.push(['Faktura (nakladnoy)', document.invoice_number
      ? `№ ${document.invoice_number}${document.invoice_date ? `, ${formatDate(document.invoice_date)}` : ''}` : '—']);
  }
  if (kind === 'intake' && showSupplier && document.payment_due_on) rows.push(['To‘lov muddati', formatDate(document.payment_due_on)]);
  rows.push([kind === 'write_off' ? 'Izoh (komissiya, sabab tafsiloti)' : 'Izoh', document.note || '—']);
  return (
    <dl className="glass-card" data-testid="document-header" style={{ padding: 18, margin: 0, display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: 'grid', gap: 4, minWidth: 0 }}>
          <dt style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>{label}</dt>
          <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function LineBatchSelect({ line, disabled, onChange }) {
  const [rows, setRows] = useState(null);
  const load = () => {
    if (rows !== null) return;
    setRows([]);
    inventoryApi.getBatches({ product_variant_id: line.variantId })
      .then(data => setRows(Array.isArray(data) ? data : data.results || []))
      .catch(() => setRows([]));
  };
  return (
    <select
      className="input-field"
      style={{ minWidth: 150, padding: '6px 8px' }}
      value={line.batchId}
      disabled={disabled}
      onFocus={load}
      onMouseDown={load}
      onChange={event => onChange(event.target.value)}
      aria-label={`${line.productName}: partiya`}
    >
      <option value="">Muddati yaqin partiyadan</option>
      {line.batchId && !rows?.some(row => String(row.id) === line.batchId) && (
        <option value={line.batchId}>{line.batchLabel || `Partiya #${line.batchId}`}</option>
      )}
      {(rows || []).filter(row => Number(row.quantity) > 0).map(row => (
        <option key={row.id} value={String(row.id)}>
          {row.batch_code || `Partiya #${row.id}`} · {row.expires_on || 'muddatsiz'} · {row.quantity} {row.unit}
        </option>
      ))}
    </select>
  );
}

/** A completed intake's debt to its supplier: how much is paid, what is left, and a way to pay it. */
function PaymentPanel({ document, showCost, canPay, onPay }) {
  const badge = paymentBadge(document);
  if (!badge) return null;
  const left = showCost ? remainingTotals(document) : {};
  return (
    <div className="glass-card" data-testid="document-payment" style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
        <span>Tovar qanday olindi: <strong>{termsLabel(document.payment_terms)}{document.payment_method ? ` · ${methodLabel(document.payment_method)}` : ''}</strong></span>
        <span>To‘lov holati: <span style={{ padding: '3px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700, color: badge.color, background: badge.background }}>{badge.label}</span></span>
        {showCost && <span>To‘langan: <strong>{amountsText(document.paid_totals) === '—' ? '0' : amountsText(document.paid_totals)}</strong></span>}
        {showCost && Object.keys(left).length > 0 && <span>Qoldi: <strong data-testid="document-payment-left">{amountsText(left)}</strong></span>}
        {document.payment_due_on && <span>Muddat: <strong>{formatDate(document.payment_due_on)}</strong></span>}
      </div>
      {canPay && document.payment_status !== 'paid' && (
        <button type="button" className="btn btn-primary" onClick={onPay}><Wallet size={16} /> To‘lash</button>
      )}
    </div>
  );
}

function SupplierQuickAddForm({ onClose, onCreated }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: '', phone_number: '', tax_id: '' });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    try {
      const supplier = await suppliersApi.create(form);
      toast.success('Ta’minotchi qo‘shildi.');
      onCreated(supplier);
    } catch (error) {
      setErrors(error.data && typeof error.data === 'object' ? error.data : {});
      toast.error(error.message);
    } finally { setBusy(false); }
  };
  const field = (name, label, props = {}) => (
    <label style={{ display: 'grid', gap: 4 }}>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
      <input className="input-field" value={form[name]} onChange={event => setForm(value => ({ ...value, [name]: event.target.value }))} {...props} />
      {errors[name] && <small className="field-error" role="alert">{String(errors[name])}</small>}
    </label>
  );
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
      {field('name', 'Nomi *', { required: true, maxLength: 255, autoFocus: true })}
      {field('phone_number', 'Telefon', { inputMode: 'tel', maxLength: 32 })}
      {field('tax_id', 'STIR (9 xonali) yoki JSHSHIR (14 xonali)', { inputMode: 'numeric', maxLength: 14 })}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !form.name.trim()}>Saqlash</button>
      </div>
    </form>
  );
}

export function SupplierQuickAdd({ isOpen, onClose, onCreated }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Yangi ta’minotchi" maxWidth={460}>
      {isOpen && <SupplierQuickAddForm onClose={onClose} onCreated={onCreated} />}
    </Modal>
  );
}

export default function DocumentEditor({ documentId, newKind }) {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const confirm = useConfirm();
  const can = usePermission();
  const { activeTenant } = useTenant();
  const [document, setDocument] = useState(null);
  const [header, setHeader] = useState(EMPTY_HEADER);
  const [lines, setLines] = useState([]);
  const [saved, setSaved] = useState(() => editorSnapshot(EMPTY_HEADER, [], newKind));
  const [loading, setLoading] = useState(Boolean(documentId));
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState('');
  const [problemKeys, setProblemKeys] = useState(new Set());
  const [suppliers, setSuppliers] = useState([]);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [payingSupplier, setPayingSupplier] = useState(null);
  const completionKey = useRef(null);
  const createdId = useRef(null);
  const quantityRefs = useRef({});
  const pendingFocus = useRef(null);

  const kind = document?.kind || newKind;
  const meta = KINDS[kind];
  const editable = (!document || document.status === 'draft') && Boolean(meta) && can(meta.permission);
  const showCost = can('catalog.view_cost_price');
  const bundleKind = isBundleKind(kind);
  // A bundle moves goods inside the shop: no supplier, no invoice, no payment date.
  const showSupplier = can('inventory.view_supplier') && kind !== 'write_off' && !bundleKind;
  const canManageSuppliers = can('inventory.manage_suppliers');
  const canPay = showCost && showSupplier && can('inventory.pay_supplier');
  const canCash = can('cashbox.record_expense');
  // New sale prices on intake lines need "Mahsulotni tahrirlash"; others see the ones entered.
  const canPrice = can('catalog.change_product');
  const canWholesale2 = can(WHOLESALE2_PERMISSION);
  const [allPrices, setAllPrices] = useState(false);
  const [labelLines, setLabelLines] = useState(null);
  const [markupRule, setMarkupRule] = useState({ percent: '', step: '0' });

  const applyDocument = useCallback(data => {
    const nextHeader = headerFromServer(data);
    const nextLines = data.lines.map(lineFromServer);
    setDocument(data);
    setHeader(nextHeader);
    setLines(nextLines);
    setSaved(editorSnapshot(nextHeader, nextLines, data.kind));
    setProblemKeys(new Set());
  }, []);

  useEffect(() => {
    // The draft this editor has just created is already on screen.
    if (!documentId || documentId === createdId.current) return undefined;
    const controller = new AbortController();
    setLoading(true);
    documentsApi.get(documentId, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        // A stocktake has its own page (an old link or a typed address may lead here).
        if (KINDS[data.kind]?.path) { navigate(documentPath(data.kind, data.id), { replace: true }); return; }
        applyDocument(data);
      })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [documentId, applyDocument, activeTenant?.id, navigate]);

  useEffect(() => {
    if (!showSupplier) return undefined;
    const controller = new AbortController();
    suppliersApi.list({ active: 'true' }, { signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setSuppliers(Array.isArray(rows) ? rows : rows.results || []); })
      .catch(() => {});
    return () => controller.abort();
  }, [showSupplier, activeTenant?.id]);

  useEffect(() => {
    // After a pick by name, the cursor waits in that product's quantity.
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const line = lines.find(item => item.key === target.key) || lines.find(item => isPlainLineOf(item, target.variantId));
    const input = line && quantityRefs.current[line.key];
    if (input) { input.focus(); input.select(); }
  }, [lines]);

  const dirty = editorSnapshot(header, lines, kind) !== saved;
  useEffect(() => {
    if (!dirty || !editable) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, editable]);

  const totals = useMemo(() => editorTotals(lines, kind), [lines, kind]);
  const priceColumns = kind === 'intake' && (canPrice || lines.some(hasNewPrices));
  const morePrices = priceColumns && (allPrices || lines.some(line => line.newPrices?.price_min || line.newPrices?.price_partner));
  const pricesEditable = editable && canPrice;
  const roundingCurrency = lines[0]?.currency || 'UZS';

  const updateLine = (key, field, value) => {
    setLines(current => current.map(line => (line.key === key ? { ...line, [field]: value } : line)));
    setProblemKeys(current => { if (!current.has(key)) return current; const next = new Set(current); next.delete(key); return next; });
  };
  const updatePrice = (key, field, value) => {
    setLines(current => current.map(line => (line.key === key ? { ...line, newPrices: { ...line.newPrices, [field]: value } } : line)));
    setProblemKeys(current => { if (!current.has(key)) return current; const next = new Set(current); next.delete(key); return next; });
  };
  // The markup tool: every line with a purchase price gets cost + percent as its new sale price.
  const applyMarkup = () => {
    const percent = numberInput(markupRule.percent, { signed: true });
    if (percent === '' || percent === '-' || !Number.isFinite(Number(percent))) { toast.error('Ustama foizini kiriting.'); return; }
    let priced = 0;
    // The rounding steps are in the first line's currency; a line in the other currency is not rounded.
    const next = lines.map(line => {
      const step = line.currency === roundingCurrency ? markupRule.step : '0';
      const price = line.costPrice !== '' ? priceFromMarkup(line.costPrice, percent, step) : '';
      if (price === '') return line;
      priced += 1;
      return { ...line, newPrices: { ...line.newPrices, price_recommended: price } };
    });
    setLines(next);
    if (priced) toast.success(`${priced} ta qatorga sotuv narxi hisoblandi. Hujjat yakunlanganda tovar narxi o‘zgaradi.`);
    if (priced < lines.length) toast.error(`${lines.length - priced} ta qatorda asl narx yo‘q: sotuv narxi hisoblanmadi.`);
  };
  const removeLine = key => setLines(current => current.filter(line => line.key !== key));
  const pickVariant = (variant, { scanned = false } = {}) => {
    // Built outside the updater and merged against the newest rows, so two scans whose
    // lookups finish close together both land.
    const fresh = lineFromVariant(variant, kind);
    // A bundle document names one bundle: picking another replaces it instead of adding a row.
    setLines(current => (bundleKind ? [fresh] : addVariant(current, variant, kind, fresh).lines));
    // A scanner sends the next code at once, so after a scan the cursor stays in the
    // search box; a product chosen by name moves the cursor to its quantity.
    if (!scanned) pendingFocus.current = { key: fresh.key, variantId: variant.id };
    if (!showCost || lines.some(line => isPlainLineOf(line, variant.id))) return;
    // The search result has no purchase price; the stock card has the last one.
    inventoryApi.getStockDetail(variant.id)
      .then(stock => setLines(current => withLastCost(current, fresh.key, stock?.last_cost_price, kind)))
      .catch(() => {});
  };

  const payload = () => ({
    supplier_id: kind === 'write_off' || !showSupplier ? undefined : (header.supplierId ? Number(header.supplierId) : null),
    invoice_number: header.invoiceNumber.trim(),
    invoice_date: header.invoiceDate || null,
    ...(kind === 'intake' && showSupplier ? termsPayload(header, { canPay }) : {}),
    note: header.note.trim(),
    lines: lines.map(line => linePayload(line, kind, { prices: canPrice })),
  });

  const report = problems => {
    setProblemKeys(new Set(problems.map(problem => problem.key).filter(Boolean)));
    toast.error(problems[0].message);
  };

  const save = async ({ quiet = false } = {}) => {
    const problems = lineProblems(lines, kind);
    if (problems.length) { report(problems); return null; }
    const moneyProblem = kind === 'intake' ? termsProblem(header, totals.cost, { canPay, canCash }) : '';
    if (moneyProblem) { toast.error(moneyProblem); return null; }
    const body = payload();
    if (body.supplier_id === undefined) delete body.supplier_id;
    const data = document
      ? await documentsApi.update(document.id, body)
      : await documentsApi.create({ ...body, kind, idempotency_key: newKey() });
    applyDocument(data);
    if (!document) {
      // The same editor goes on under the document's own address: no reload, nothing lost.
      createdId.current = data.id;
      navigate(`/inventory/documents/${data.id}`, { replace: true, state: { pageKey: location.state?.pageKey || location.pathname } });
    }
    if (!quiet) toast.success('Qoralama saqlandi. Ombor qoldig‘i hali o‘zgarmadi.');
    return data;
  };

  const run = async (name, work) => {
    if (busy) return;
    setBusy(name);
    try { await work(); } catch (error) { toast.error(error.message || 'Amal bajarilmadi.'); } finally { setBusy(''); }
  };

  const onSave = () => run('save', () => save());

  const onComplete = () => run('complete', async () => {
    const problems = lineProblems(lines, kind, { completing: true });
    if (problems.length) { report(problems); return; }
    const moneyProblem = kind === 'intake' ? termsProblem(header, totals.cost, { canPay, canCash, completing: true }) : '';
    if (moneyProblem) { toast.error(moneyProblem); return; }
    const bundleMessage = kind === 'assemble'
      ? `${formatNumber(lines[0]?.quantity || 0, 3)} ta to‘plam yig‘iladi: tarkibidagi tovarlar ombordan chiqib, to‘plam o‘zi kirim bo‘ladi. Do‘kon mulki kamaymaydi — qiymat to‘plamga o‘tadi.`
      : `${formatNumber(lines[0]?.quantity || 0, 3)} ta to‘plam ajratiladi: to‘plam ombordan chiqib, tarkibidagi tovarlar qaytadi. Do‘kon mulki kamaymaydi — qiymat tovarlarga qaytadi.`;
    const accepted = await confirm({
      title: `${meta.label} hujjatini yakunlash`,
      message: bundleKind ? bundleMessage : kind === 'intake'
        ? `${lines.length} ta qator omborga kirim qilinadi. ${showSupplier && showCost ? `${termsSentence(header, totals.cost)} ` : ''}Yakunlangan hujjat o‘zgarmaydi; xato bo‘lsa, qaytarish yoki hisobdan chiqarish hujjati bilan tuzatiladi.`
        : `${lines.length} ta qator ombordan chiqariladi. Yakunlangan hujjat o‘zgarmaydi; xato bo‘lsa, kirim hujjati bilan tuzatiladi.`,
      confirmText: 'Yakunlash',
      cancelText: 'Orqaga',
      type: 'warning',
    });
    if (!accepted) return;
    let current = document;
    if (!current || dirty) current = await save({ quiet: true });
    if (!current) return;
    completionKey.current ||= newKey();
    let data;
    try {
      data = await documentsApi.complete(current.id, completionKey.current);
    } catch (error) {
      // The recipe changed after the draft was written (F-12): nothing moved. Show what it
      // would move now and let the person save the draft again before trying once more.
      if (error?.status === 409 && error.data?.code === 'bundle_recipe_changed') {
        completionKey.current = null;
        if (error.data.document) applyDocument(error.data.document);
        toast.error(error.data.detail || 'To‘plam tarkibi o‘zgargan.');
        return;
      }
      throw error;
    }
    completionKey.current = null;
    applyDocument(data);
    toast.success(`${data.display_number} yakunlandi. Ombor qoldig‘i yangilandi.`);
  });

  const onCancelDraft = () => run('cancel', async () => {
    const data = await documentsApi.cancel(document.id, cancelReason.trim());
    setCancelOpen(false);
    setCancelReason('');
    applyDocument(data);
    toast.success('Qoralama bekor qilindi. Ombor qoldig‘i o‘zgarmadi.');
  });

  const onExcel = () => run('excel', async () => {
    const blob = await documentsApi.exportExcel(document.id);
    downloadFile(blob, `ilbi-${document.display_number}.xlsx`);
  });

  const onPay = () => run('pay', async () => {
    // The card brings the supplier's current balance into the payment form.
    setPayingSupplier(await suppliersApi.get(document.supplier));
  });

  const onPaid = () => {
    setPayingSupplier(null);
    documentsApi.get(document.id).then(applyDocument).catch(error => toast.error(error.message));
  };

  const onPrint = () => {
    if (!document) return;
    printInvoiceA4(PRINT_ID, `ILBI ${document.display_number}`);
  };

  const onBack = async () => {
    if (dirty && editable && !(await confirm({
      title: 'Saqlanmagan o‘zgarishlar',
      message: 'Hujjatdagi o‘zgarishlar saqlanmagan. Chiqib ketilsinmi?',
      confirmText: 'Chiqish',
      cancelText: 'Qolish',
      type: 'warning',
    }))) return;
    navigate('/inventory/documents');
  };

  if (!meta && !loading) {
    return <div className="glass-card" style={{ padding: 24 }}>Hujjat turi noto‘g‘ri. <Link to="/inventory/documents">Ro‘yxatga qaytish</Link></div>;
  }
  if (loading) return <div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><IlbiLoader size={56} /></div>;
  if (!document && !loadError && !can(meta.permission)) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24, display: 'grid', gap: 12 }}>
        <span>“{meta.title}” yaratish uchun ruxsat kerak. Do‘kon egasidan so‘rang.</span>
        <Link to="/inventory/documents" className="btn btn-secondary" style={{ justifySelf: 'start' }}>Ro‘yxatga qaytish</Link>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24, display: 'grid', gap: 12 }}>
        <strong>Hujjatni ochib bo‘lmadi</strong>
        <span>{loadError.message}</span>
        <Link to="/inventory/documents" className="btn btn-secondary" style={{ justifySelf: 'start' }}>Ro‘yxatga qaytish</Link>
      </div>
    );
  }

  const out = kind !== 'intake';
  // The recipe changed after this draft was written (F-12): saving it again is what says the
  // person has seen the new one, so "Qoralamani saqlash" stays available with nothing edited.
  const recipeChanged = Boolean(document?.bundle?.changed);
  // Taking a bundle apart may name which of its batches; assembling takes the components in
  // their own order, so it has no batch column.
  const batchColumn = out && kind !== 'assemble';
  const supplierOptions = [
    { value: '', label: kind === 'supplier_return' ? 'Ta’minotchini tanlang' : 'Ta’minotchisiz' },
    ...suppliers.map(supplier => ({ value: String(supplier.id), label: supplier.tax_id ? `${supplier.name} · STIR ${supplier.tax_id}` : supplier.name })),
  ];
  if (header.supplierId && !suppliers.some(supplier => String(supplier.id) === header.supplierId) && document?.supplier_name) {
    supplierOptions.push({ value: header.supplierId, label: document.supplier_name });
  }
  const printLines = lines;

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="document-editor">
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <button type="button" className="btn btn-secondary" onClick={onBack} aria-label="Hujjatlar ro‘yxatiga qaytish"><ArrowLeft size={16} /></button>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 20 }}>
              {meta.label} {document ? document.display_number : '(yangi)'}
            </h2>
            <small style={{ color: 'var(--text-muted)' }}>
              {document
                ? `Tuzdi: ${document.created_by_name} · ${formatDateTime(document.created_at)}${document.completed_at ? ` · Yakunladi: ${document.completed_by_name} · ${formatDateTime(document.completed_at)}` : ''}`
                : 'Qoralama saqlanmaguncha hujjat raqami berilmaydi.'}
            </small>
          </div>
          <StatusBadge status={document?.status || 'draft'} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {document && <button type="button" className="btn btn-secondary" onClick={onPrint}><Printer size={16} /> Chop etish (A4)</button>}
          {kind === 'intake' && lines.length > 0 && (
            <button type="button" className="btn btn-secondary" data-testid="document-labels" onClick={() => setLabelLines(labelLinesOf(lines))}>
              <Barcode size={16} /> Yorliqlar
            </button>
          )}
          {document && (
            <button type="button" className="btn btn-secondary" onClick={onExcel} disabled={busy === 'excel'}>
              <FileSpreadsheet size={16} /> Excel
            </button>
          )}
          {editable && document && (
            <button type="button" className="btn btn-secondary" onClick={() => setCancelOpen(true)} disabled={Boolean(busy)}>
              <XCircle size={16} /> Bekor qilish
            </button>
          )}
          {editable && (
            <button type="button" className="btn btn-secondary" onClick={onSave} disabled={Boolean(busy) || (document && !dirty && !recipeChanged)}>
              <Save size={16} /> {busy === 'save' ? 'Saqlanmoqda…' : 'Qoralamani saqlash'}
            </button>
          )}
          {editable && (
            <button type="button" className="btn btn-primary" onClick={onComplete} disabled={Boolean(busy) || !lines.length}>
              <CheckCircle2 size={16} /> {busy === 'complete' ? 'Yakunlanmoqda…' : 'Yakunlash'}
            </button>
          )}
        </div>
      </div>

      {document?.status === 'cancelled' && (
        <div className="glass-card" role="status" style={{ padding: 14 }}>
          Bu qoralama bekor qilingan{document.cancel_reason ? `: ${document.cancel_reason}` : '.'} Ombor qoldig‘iga ta’sir qilmagan.
        </div>
      )}

      {!editable && document && <HeaderSummary document={document} kind={kind} showSupplier={showSupplier} />}
      {document?.status === 'completed' && showSupplier && (
        <PaymentPanel document={document} showCost={showCost} canPay={canPay && Boolean(document.supplier)} onPay={onPay} />
      )}
      {editable && (
      <div className="glass-card" style={{ padding: 18, display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
        {showSupplier && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 6, minWidth: 0 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Ta’minotchi{kind === 'supplier_return' ? ' *' : ''}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <CustomSelect
                  value={header.supplierId}
                  onChange={value => setHeader(current => ({ ...current, supplierId: String(value || '') }))}
                  options={supplierOptions}
                  searchable
                  fullWidth
                  data-api-field="supplier_id"
                />
              </div>
              {canManageSuppliers && (
                <button type="button" className="btn btn-secondary" onClick={() => setQuickAddOpen(true)} title="Yangi ta’minotchi qo‘shish" aria-label="Yangi ta’minotchi qo‘shish">
                  <Plus size={16} />
                </button>
              )}
            </div>
          </div>
        )}
        {kind !== 'write_off' && !bundleKind && (
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Faktura (nakladnoy) raqami</span>
            <input className="input-field" value={header.invoiceNumber} maxLength={64}
              onChange={event => setHeader(current => ({ ...current, invoiceNumber: event.target.value }))} />
          </label>
        )}
        {kind !== 'write_off' && !bundleKind && (
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Faktura sanasi</span>
            <input className="input-field" type="date" value={header.invoiceDate}
              onChange={event => setHeader(current => ({ ...current, invoiceDate: event.target.value }))} />
          </label>
        )}
        <label style={{ display: 'grid', gap: 6, gridColumn: kind === 'write_off' || bundleKind ? '1 / -1' : undefined }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{kind === 'write_off' ? 'Izoh (komissiya, sabab tafsiloti)' : 'Izoh'}</span>
          <input className="input-field" value={header.note} maxLength={2000}
            onChange={event => setHeader(current => ({ ...current, note: event.target.value }))} />
        </label>
      </div>
      )}

      {editable && kind === 'intake' && showSupplier && (
        <SupplierTermsPanel header={header} totals={totals.cost} canPay={canPay} canCash={canCash}
          supplier={suppliers.find(supplier => String(supplier.id) === header.supplierId)}
          onChange={change => setHeader(current => ({ ...current, ...change }))} />
      )}

      {bundleKind && (
        <div className="glass-card" role="note" style={{ padding: '12px 18px' }}>
          {kind === 'assemble'
            ? 'To‘plamni tanlang va nechta yig‘ilishini yozing. Tarkibidagi tovarlar ombordan chiqadi, to‘plam o‘zi kirim bo‘ladi.'
            : 'To‘plamni tanlang va nechtasi ajratilishini yozing. To‘plam ombordan chiqadi, tarkibidagi tovarlar qaytadi.'}
          {' '}Tarkibni <Link to="/catalog/bundles">To‘plamlar</Link> sahifasida kiritasiz.
        </div>
      )}

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        {editable && (
          <div style={{ padding: 14, borderBottom: '1px solid var(--border-color, rgba(148,163,184,0.25))' }}>
            <VariantSearchBox onPick={pickVariant} autoFocus={!documentId} />
            {kind === 'intake' && pricesEditable && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 12 }} data-testid="intake-price-tools">
                {showCost && (
                  <>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Sotuv narxi = asl narx +</span>
                    <input className="input-field" inputMode="decimal" style={{ width: 80, padding: '6px 8px' }} value={markupRule.percent}
                      aria-label="Ustama foizi" placeholder="25" onChange={event => setMarkupRule({ ...markupRule, percent: event.target.value })} />
                    <span style={{ fontSize: 13 }}>%</span>
                    <div style={{ minWidth: 170 }}>
                      <CustomSelect value={markupRule.step} onChange={value => setMarkupRule({ ...markupRule, step: String(value) })} fullWidth
                        aria-label="Yaxlitlash" options={(ROUNDING[roundingCurrency] || ROUNDING.UZS).map(option => ({ ...option, label: option.value === '0' ? option.label : `${option.label}, yuqoriga` }))} />
                    </div>
                    <button type="button" className="btn btn-secondary" onClick={applyMarkup} disabled={!lines.length}>Hisoblash</button>
                  </>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, marginLeft: 'auto' }}>
                  <input type="checkbox" checked={morePrices} onChange={event => setAllPrices(event.target.checked)}
                    disabled={lines.some(line => line.newPrices?.price_min || line.newPrices?.price_partner)} />
                  {canWholesale2 ? 'Ulgurji 1 va Ulgurji 2 ni ham yozish' : 'Ulgurji 1 ni ham yozish'}
                </label>
              </div>
            )}
          </div>
        )}
        <div className="table-responsive">
          <table className="data-table" data-testid="document-lines">
            <thead>
              <tr>
                <th style={{ width: 44 }}>№</th>
                <th>Tovar</th>
                {editable && <th>Omborda</th>}
                <th>Miqdor</th>
                {kind === 'intake' && showCost && <th>Asl narx</th>}
                {morePrices && canWholesale2 && <th>Ulgurji 2</th>}
                {morePrices && <th>Ulgurji 1</th>}
                {priceColumns && <th>Sotuv narxi</th>}
                {kind === 'intake' && <th>Partiya kodi</th>}
                {kind === 'intake' && <th>Yaroqlilik</th>}
                {batchColumn && <th>Partiya</th>}
                {kind === 'write_off' && <th>Sabab</th>}
                {showCost && <th>{out ? 'Qiymat' : 'Summa'}</th>}
                <th>Izoh</th>
                {editable && <th aria-label="Amallar" />}
              </tr>
            </thead>
            <tbody>
              {!lines.length && (
                <tr><td colSpan={15} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                  {editable ? 'Tovarni qidiring yoki shtrix-kodini skanerlang.' : 'Qatorlar yo‘q.'}
                </td></tr>
              )}
              {lines.map((line, index) => {
                const flagged = problemKeys.has(line.key);
                const costTotal = lineCostTotal(line, kind);
                return (
                  <tr key={line.key} style={flagged ? { outline: '2px solid var(--danger, #dc2626)', outlineOffset: -2 } : undefined}>
                    <td>{index + 1}</td>
                    <td style={{ minWidth: 220 }}>
                      <strong>{line.productName}</strong>{line.variantName ? ` / ${line.variantName}` : ''}
                      <div><small style={{ color: 'var(--text-muted)' }}>SKU {line.sku}{line.barcode ? ` · #${line.barcode}` : ''}</small></div>
                    </td>
                    {editable && <td style={{ whiteSpace: 'nowrap' }}>{line.stockQuantity != null ? formatNumber(line.stockQuantity, 3) : '—'} {line.unit}</td>}
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {editable ? (
                        <input
                          ref={element => { quantityRefs.current[line.key] = element; }}
                          className="input-field" inputMode="decimal" style={{ width: 96, padding: '6px 8px' }}
                          value={line.quantity}
                          aria-label={`${line.productName}: miqdor`}
                          aria-invalid={flagged || undefined}
                          onChange={event => updateLine(line.key, 'quantity', decimalInput(event.target.value))}
                        />
                      ) : formatNumber(line.quantity, 3)}
                      {' '}<small>{line.unit}</small>
                      {editable && kind === 'intake' && line.pack && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }} data-testid={`line-pack-${line.key}`}>
                          <input
                            className="input-field" inputMode="decimal" style={{ width: 56, padding: '4px 6px', fontSize: 12 }}
                            value={line.packs}
                            placeholder="0"
                            aria-label={`${line.productName}: ${line.pack.name} soni`}
                            onChange={event => {
                              const packs = decimalInput(event.target.value);
                              updateLine(line.key, 'packs', packs);
                              const units = packQuantity(packs, { pack_size: line.pack.size });
                              if (units) updateLine(line.key, 'quantity', String(units));
                            }}
                          />
                          <small style={{ color: 'var(--text-muted)' }}>{line.pack.name} × {formatNumber(line.pack.size, 3)}</small>
                        </div>
                      )}
                    </td>
                    {kind === 'intake' && showCost && (
                      <td>
                        {editable ? (
                          <input className="input-field" inputMode="decimal" style={{ width: 120, padding: '6px 8px' }}
                            value={line.costPrice} placeholder={line.costHidden ? 'saqlangan' : '0'}
                            aria-label={`${line.productName}: asl narx`}
                            onChange={event => updateLine(line.key, 'costPrice', decimalInput(event.target.value))} />
                        ) : (line.costPrice ? moneyText(Math.round(Number(line.costPrice) * 100), line.currency) : '—')}
                      </td>
                    )}
                    {morePrices && canWholesale2 && (
                      <NewPriceCell line={line} field="price_min" editable={pricesEditable} showCost={false}
                        onChange={value => updatePrice(line.key, 'price_min', value)} />
                    )}
                    {morePrices && (
                      <NewPriceCell line={line} field="price_partner" editable={pricesEditable} showCost={false}
                        onChange={value => updatePrice(line.key, 'price_partner', value)} />
                    )}
                    {priceColumns && (
                      <NewPriceCell line={line} field="price_recommended" editable={pricesEditable} showCost={showCost}
                        onChange={value => updatePrice(line.key, 'price_recommended', value)} />
                    )}
                    {kind === 'intake' && (
                      <td>
                        {editable ? (
                          <input className="input-field" style={{ width: 110, padding: '6px 8px' }} maxLength={80} value={line.batchCode}
                            aria-label={`${line.productName}: partiya kodi`}
                            onChange={event => updateLine(line.key, 'batchCode', event.target.value)} />
                        ) : (line.batchCode || '—')}
                      </td>
                    )}
                    {kind === 'intake' && (
                      <td>
                        {editable ? (
                          <input className="input-field" type="date" style={{ padding: '6px 8px' }} value={line.expiresOn}
                            aria-label={`${line.productName}: yaroqlilik muddati`}
                            onChange={event => updateLine(line.key, 'expiresOn', event.target.value)} />
                        ) : (line.expiresOn || '—')}
                      </td>
                    )}
                    {batchColumn && (
                      <td>
                        {editable
                          ? <LineBatchSelect line={line} onChange={value => updateLine(line.key, 'batchId', value)} />
                          : (line.batchLabel || 'Muddati yaqin partiyadan')}
                      </td>
                    )}
                    {kind === 'write_off' && (
                      <td>
                        {editable ? (
                          <select className="input-field" style={{ padding: '6px 8px' }} value={line.reason || 'other'}
                            aria-label={`${line.productName}: sabab`}
                            onChange={event => updateLine(line.key, 'reason', event.target.value)}>
                            {REASONS.map(reason => <option key={reason.value} value={reason.value}>{reason.label}</option>)}
                          </select>
                        ) : (REASONS.find(reason => reason.value === line.reason)?.label || '—')}
                      </td>
                    )}
                    {showCost && (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {costTotal != null ? moneyText(costTotal, line.currency) : '—'}
                        {out && document?.status !== 'completed' && costTotal != null && <div><small style={{ color: 'var(--text-muted)' }}>taxminiy</small></div>}
                      </td>
                    )}
                    <td>
                      {editable ? (
                        <input className="input-field" style={{ minWidth: 120, padding: '6px 8px' }} maxLength={255} value={line.note}
                          aria-label={`${line.productName}: izoh`}
                          onChange={event => updateLine(line.key, 'note', event.target.value)} />
                      ) : (line.note || '')}
                    </td>
                    {editable && (
                      <td>
                        <button type="button" className="table-action-btn" onClick={() => removeLine(line.key)}
                          aria-label={`${line.productName} qatorini o‘chirish`} title="Qatorni o‘chirish">
                          <Trash2 size={16} />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '14px 18px', display: 'flex', flexWrap: 'wrap', gap: 24, justifyContent: 'flex-end', borderTop: '1px solid var(--border-color, rgba(148,163,184,0.25))' }}>
          <span>Qatorlar: <strong>{lines.length}</strong></span>
          {showCost && <span>{out ? 'Asl narx qiymati' : 'Kirim summasi'}: <strong data-testid="document-cost-total">{totalsText(totals.cost)}</strong>{!totals.costKnown && lines.length ? ' (to‘liq emas)' : ''}</span>}
          {kind === 'intake' && <span>Sotuv summasi: <strong>{totalsText(totals.sale)}</strong></span>}
          {kind === 'intake' && showCost && totals.profit && <span>Kutilgan daromad: <strong>{totalsText(totals.profit)}</strong></span>}
        </div>
      </div>

      {bundleKind && (
        <BundlePanel
          bundle={document?.bundle || (lines.length ? { components: [] } : null)}
          costs={document?.bundle_cost}
          kind={kind}
          status={document?.status}
          currency={lines[0]?.currency || 'UZS'}
        />
      )}

      {labelLines && <ProductLabelsModal lines={labelLines} canGenerate={canPrice} onClose={() => setLabelLines(null)} />}
      {document && (
        <DocumentPrintSheet
          id={PRINT_ID}
          document={document}
          lines={printLines}
          shopName={activeTenant?.name || ''}
          showCost={showCost}
          showSupplier={showSupplier}
          totals={totals}
        />
      )}

      {canPay && (
        <SupplierPaymentModal
          supplier={payingSupplier}
          document={payingSupplier ? document : null}
          onClose={() => setPayingSupplier(null)}
          onPaid={onPaid}
        />
      )}

      <SupplierQuickAdd
        isOpen={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        onCreated={supplier => {
          setSuppliers(current => [...current, supplier].sort((a, b) => a.name.localeCompare(b.name)));
          setHeader(current => ({ ...current, supplierId: String(supplier.id) }));
          setQuickAddOpen(false);
        }}
      />

      <Modal isOpen={cancelOpen} onClose={() => setCancelOpen(false)} title="Qoralamani bekor qilish" maxWidth={460}>
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0 }}>Qoralama ro‘yxatda “Bekor qilingan” bo‘lib qoladi. Ombor qoldig‘i o‘zgarmaydi.</p>
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Sabab (ixtiyoriy)</span>
            <textarea className="input-field" rows={3} maxLength={2000} value={cancelReason} onChange={event => setCancelReason(event.target.value)} />
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCancelOpen(false)}>Orqaga</button>
            <button type="button" className="btn btn-danger" onClick={onCancelDraft} disabled={busy === 'cancel'}>Bekor qilish</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
