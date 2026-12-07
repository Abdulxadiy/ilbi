import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, RefreshCw, Search } from 'lucide-react';
import { catalogApi, documentsApi, stockAnalysisApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { useConfirm } from '../context/ConfirmContext';
import IlbiLoader from '../components/common/IlbiLoader';
import CustomDatePicker from '../components/common/CustomDatePicker';
import CustomSelect from '../components/common/CustomSelect';
import DateRangeFilter from '../components/common/DateRangeFilter';
import { ReportNotes } from '../components/reports/ReportParts';
import NormDialog from '../components/stockAnalysis/NormDialog';
import PlanningSettingsDialog from '../components/stockAnalysis/PlanningSettingsDialog';
import {
  AbcView,
  BalanceView,
  FrozenView,
  OutOfStockView,
  ReorderView,
  UnsoldView,
} from '../components/stockAnalysis/StockAnalysisViews';
import { categoryOptions } from '../components/inventory/stocktake/stocktakeModel';
import { usePermission } from '../components/inventory/documents/usePermission';
import { useDebouncedValue } from '../hooks/usePaginatedList';
import { downloadFile } from '../utils/downloadFile';
import { presetRange } from '../utils/dateRange';
import { shopDayKey } from '../utils/displayFormat';
import {
  ANALYSIS_TABS,
  MAX_BALANCE_DAYS,
  MAX_DRAFT_LINES,
  MAX_OOS_DAYS,
  OOS_PRESETS,
  UNSOLD_DAYS,
  analysisFileName,
  analysisParams,
  draftLines,
  draftNote,
  supplierFileName,
  tabOf,
} from '../utils/stockAnalysis';
import '../components/stockAnalysis/StockAnalysis.css';

const VIEWS = { reorder: ReorderView, balance: BalanceView, abc: AbcView, oos: OutOfStockView, frozen: FrozenView, unsold: UnsoldView };

function newKey() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function Choice({ label, options, value, onChange }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(option => (
        <button key={option.value} type="button" role="radio" aria-checked={value === option.value}
          className={value === option.value ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 12px' }}
          onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>{label}</span>
      {children}
    </div>
  );
}

/**
 * Warehouse analysis (iDokon stage 3): the recommended order with stock norms, stock on a date and
 * the movements of a period, ABC, out-of-stock days, frozen money and goods that do not sell.
 * Every tab has the same filters (currency, category, search) and an Excel file of all its rows.
 */
export default function InventoryAnalysis() {
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const can = usePermission();
  const { activeTenant } = useTenant();
  const tenantId = activeTenant?.id ?? null;
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = tabOf(searchParams.get('tahlil'));
  const kind = tab.key;
  const today = shopDayKey();

  const [currency, setCurrency] = useState('UZS');
  const [pickedCategory, setCategory] = useState('');
  const [categories, setCategories] = useState([]);
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText.trim(), 300);
  const [showAll, setShowAll] = useState(false);
  const [balanceMode, setBalanceMode] = useState('date');
  const [day, setDay] = useState(today);
  const [range, setRange] = useState(() => ({ ...presetRange('month', today), preset: 'month' }));
  const [showZero, setShowZero] = useState(false);
  const [abcDay, setAbcDay] = useState(today);
  const [oosRange, setOosRange] = useState(() => ({ ...presetRange('days30', today), preset: 'days30' }));
  const [days, setDays] = useState(30);

  const [result, setResult] = useState({ key: null, kind: null, tenantId: null, report: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [normFor, setNormFor] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const allowed = can('inventory.view_stock');
  const canDraft = can('inventory.add_stock_intake');

  const categoryChoices = useMemo(
    () => categoryOptions(categories.filter(row => !row.currency || row.currency === currency)),
    [categories, currency],
  );
  // A category of the other currency (or of another shop) is not asked for.
  const category = categoryChoices.some(option => option.value === pickedCategory) ? pickedCategory : '';
  const filters = { currency, category, search, supplier: '', showAll, balanceMode, day, range, showZero, abcDay, oosRange, days };
  const params = analysisParams(kind, filters);
  const paramsKey = JSON.stringify(params);
  const problem = (kind === 'balance' && balanceMode === 'date' && !day && 'Sanani tanlang.')
    || (kind === 'abc' && !abcDay && 'Tahlil sanasini tanlang.') || '';
  const requestKey = JSON.stringify([kind, tenantId, paramsKey, attempt]);

  // The shop's categories; the filter offers those of the chosen currency.
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    catalogApi.getCategories()
      .then(rows => { if (current) setCategories(rows?.results || rows || []); })
      .catch(() => { if (current) setCategories([]); });
    return () => { current = false; };
  }, [allowed, tenantId]);

  useEffect(() => {
    if (!allowed || problem) return undefined;
    // A newer filter cancels the older request, so it cannot overwrite it.
    const controller = new AbortController();
    stockAnalysisApi.get(kind, JSON.parse(paramsKey), { signal: controller.signal })
      .then(report => { if (!controller.signal.aborted) setResult({ key: requestKey, kind, tenantId, report, error: null }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key: requestKey, kind, tenantId, report: null, error }); });
    return () => controller.abort();
  }, [allowed, problem, requestKey, kind, paramsKey, tenantId]);

  const showTab = next => setSearchParams(previous => {
    const query = new URLSearchParams(previous);
    if (next.slug === ANALYSIS_TABS[0].slug) query.delete('tahlil');
    else query.set('tahlil', next.slug);
    return query;
  }, { replace: true });

  if (!allowed) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Ombor tahlilini ko‘rish uchun “Qoldiqlarni ko‘rish” ruxsati kerak. Do‘kon egasidan so‘rang.
      </div>
    );
  }

  const fresh = result.key === requestKey;
  const loading = !problem && !fresh;
  // While the next answer loads, the last one for this shop and tab stays on screen, dimmed.
  const report = !problem && result.tenantId === tenantId && result.kind === kind ? result.report : null;
  const View = VIEWS[kind];
  const reload = () => setAttempt(value => value + 1);

  // `busy` names the button that is preparing its file: "all" or "supplier:<name>".
  const exportExcel = async (exportKind, query, fileName, busy) => {
    setExporting(busy);
    try {
      const blob = await stockAnalysisApi.exportExcel(exportKind, query);
      downloadFile(blob, fileName);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setExporting('');
    }
  };
  const onExcel = () => exportExcel(kind, params, analysisFileName(kind, currency, today), 'all');
  const onSupplierExcel = group => exportExcel(
    'reorder',
    { ...analysisParams('reorder', filters), supplier: group.supplier || '-' },
    supplierFileName(group.supplier, currency, today),
    `supplier:${group.supplier}`,
  );

  // A draft intake for one supplier (or, without the supplier right, for everything): the
  // server's own list for that supplier, so rows beyond the screen's first 1000 come too.
  const onDraft = async group => {
    if (drafting) return;
    const scoped = Boolean(report?.suppliers);
    const name = scoped ? group.supplier_label : '';
    setDrafting(true);
    try {
      const query = { ...analysisParams('reorder', { ...filters, showAll: false }), ...(scoped ? { supplier: group.supplier || '-' } : {}) };
      const answer = await stockAnalysisApi.get('reorder', query);
      const ordered = answer.rows.filter(row => Number(row.order) > 0);
      if (!ordered.length) { toast.info('Bu ro‘yxatda hozir buyurtma kerak bo‘lgan tovar yo‘q.'); return; }
      const lines = draftLines(ordered, { money: answer.money });
      const accepted = await confirm({
        title: 'Kirim qoralamasi',
        message: `${name ? `${name}: ` : ''}${lines.length} ta tovar buyurtma miqdori bilan kirim qoralamasiga qo‘shiladi${ordered.length > MAX_DRAFT_LINES ? ` (birinchi ${MAX_DRAFT_LINES} tasi)` : ''}. Ombor qoldig‘i o‘zgarmaydi: tovar kelganda miqdor va narxlarni tekshirib, hujjatni yakunlaysiz.`,
        confirmText: 'Qoralama yaratish',
        cancelText: 'Orqaga',
        type: 'info',
      });
      if (!accepted) return;
      const document = await documentsApi.create({
        kind: 'intake',
        ...(scoped && group.supplier_id ? { supplier_id: group.supplier_id } : {}),
        note: draftNote(scoped ? group : {}, today),
        lines,
        idempotency_key: newKey(),
      });
      toast.success(`${document.display_number || 'Kirim'} qoralamasi yaratildi. Ombor qoldig‘i hali o‘zgarmadi.`);
      navigate(`/inventory/documents/${document.id}`);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDrafting(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="stock-analysis">
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }} data-testid="stock-analysis-filters">
        <div role="tablist" aria-label="Tahlil turi" className="stock-analysis-tabs">
          {ANALYSIS_TABS.map(item => (
            <button key={item.key} type="button" role="tab" aria-selected={kind === item.key}
              className={kind === item.key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 14px' }}
              onClick={() => showTab(item)}>
              {item.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>{tab.title}</h2>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 13 }}>{tab.text}</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onExcel} disabled={Boolean(problem) || Boolean(exporting)}>
            <FileSpreadsheet size={16} aria-hidden="true" /> {exporting === 'all' ? 'Tayyorlanmoqda...' : 'Excel'}
          </button>
        </div>

        {kind === 'balance' && (
          <div style={{ display: 'grid', gap: 10 }}>
            <Choice label="Qoldiq yoki harakat" value={balanceMode} onChange={setBalanceMode}
              options={[{ value: 'date', label: 'Sanadagi qoldiq' }, { value: 'period', label: 'Davr harakati' }]} />
            {balanceMode === 'date' ? (
              <Field label="Qaysi kun oxiridagi qoldiq">
                <div style={{ maxWidth: 240 }}>
                  <CustomDatePicker size="sm" value={day} max={today} clearable={false} onChange={picked => setDay(typeof picked === 'string' ? picked : '')} />
                </div>
              </Field>
            ) : (
              <DateRangeFilter value={range} preset={range.preset} maxDays={MAX_BALANCE_DAYS} label="Davr"
                onChange={(picked, { preset }) => setRange({ dateFrom: picked.dateFrom, dateTo: picked.dateTo, preset })} />
            )}
          </div>
        )}
        {kind === 'abc' && (
          <Field label="Tahlil sanasi (shu kungacha 90 kun)">
            <div style={{ maxWidth: 240 }}>
              <CustomDatePicker size="sm" value={abcDay} max={today} clearable={false} onChange={picked => setAbcDay(typeof picked === 'string' ? picked : '')} />
            </div>
          </Field>
        )}
        {kind === 'oos' && (
          <DateRangeFilter value={oosRange} preset={oosRange.preset} presets={OOS_PRESETS} maxDays={MAX_OOS_DAYS} label="Davr"
            onChange={(picked, { preset }) => setOosRange({ dateFrom: picked.dateFrom, dateTo: picked.dateTo, preset })} />
        )}
        {kind === 'unsold' && (
          <Choice label="Necha kundan beri sotilmagan" value={days} onChange={setDays}
            options={UNSOLD_DAYS.map(value => ({ value, label: `${value}+ kun` }))} />
        )}

        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', alignItems: 'end' }}>
          <Field label="Valyuta">
            <Choice label="Valyuta" value={currency} onChange={setCurrency}
              options={[{ value: 'UZS', label: 'UZS' }, { value: 'USD', label: 'USD' }]} />
          </Field>
          <Field label="Kategoriya">
            <CustomSelect value={category} onChange={value => setCategory(String(value))} fullWidth searchable aria-label="Kategoriya"
              options={[{ value: '', label: 'Barcha kategoriyalar' }, ...categoryChoices]} />
          </Field>
          <Field label="Qidiruv">
            <div style={{ position: 'relative' }}>
              <Search size={15} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="input-field" type="search" value={searchText} maxLength={100} aria-label="Tovar qidirish"
                placeholder="Nomi, SKU, kod yoki shtrix-kod" style={{ paddingLeft: 34, width: '100%' }}
                onChange={event => setSearchText(event.target.value)} />
            </div>
          </Field>
        </div>
        {(kind === 'reorder' || kind === 'balance') && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            {kind === 'reorder' ? (
              <><input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)} /> Hammasini ko‘rsatish (buyurtma kerak bo‘lmaganlar ham)</>
            ) : (
              <><input type="checkbox" checked={showZero} onChange={event => setShowZero(event.target.checked)} /> Qoldig‘i ham, harakati ham yo‘q tovarlar ham</>
            )}
          </label>
        )}
        {problem && <div role="alert" style={{ color: 'var(--danger, #b91c1c)', fontSize: 13 }}>{problem}</div>}
      </div>

      {fresh && result.error && (
        <div className="glass-card" role="alert" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{result.error.message}</span>
          <button type="button" className="btn btn-secondary" onClick={reload}>
            <RefreshCw size={16} aria-hidden="true" /> Qayta urinish
          </button>
        </div>
      )}
      {loading && !report && <div className="glass-card" style={{ padding: 28, textAlign: 'center' }}><IlbiLoader size={40} inline /></div>}

      {report && (
        <div style={{ display: 'grid', gap: 16, opacity: loading ? 0.55 : 1, transition: 'opacity 120ms' }} aria-busy={loading}
          data-testid="stock-analysis-report">
          <View report={report} mode={balanceMode}
            onNorm={kind === 'reorder' || kind === 'frozen' ? setNormFor : undefined}
            onSettings={() => setSettingsOpen(true)}
            onDraft={onDraft} canDraft={canDraft} drafting={drafting}
            onSupplierExcel={onSupplierExcel} exporting={exporting} />
          <ReportNotes notes={report.notes} />
        </div>
      )}

      {normFor !== null && <NormDialog productVariantId={normFor} onClose={() => setNormFor(null)} onSaved={reload} />}
      {settingsOpen && <PlanningSettingsDialog onClose={() => setSettingsOpen(false)} onSaved={reload} />}
    </div>
  );
}
