import { useEffect, useMemo, useState } from 'react';
import { History, RefreshCw, Search } from 'lucide-react';
import { pricesApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../context/ConfirmContext';
import IlbiLoader from '../common/IlbiLoader';
import CustomSelect from '../common/CustomSelect';
import Pagination from '../common/Pagination';
import PriceInput from '../common/PriceInput';
import { useDebouncedValue, usePaginatedList } from '../../hooks/usePaginatedList';
import { formatDateTime, formatNumber } from '../../utils/displayFormat';
import {
  BULK_METHODS,
  MAX_REVALUE_LINES,
  priceColumns,
  ROUNDING,
  applyRule,
  editPrice,
  editProblems,
  effectivePrices,
  markConflicts,
  markupPercent,
  markupText,
  moneyValue,
  numberInput,
  priceText,
  revaluePayload,
  rowName,
  tableParams,
} from '../../utils/prices';

const PAGE_SIZE = 50;
const NOTHING = new Set();
const plain = value => (value === null || value === undefined || value === '' ? '' : moneyValue(Math.round(Number(value) * 100)));

function Field({ label, children }) {
  return <label className="price-field"><span>{label}</span>{children}</label>;
}

function Markup({ price, cost }) {
  const value = markupPercent(price, cost);
  if (value === null) return null;
  return (
    <div className="price-markup" data-tone={value < 0 ? 'danger' : 'ok'} title="Oxirgi asl narxga nisbatan ustama">
      ustama {markupText(price, cost)}
    </div>
  );
}

/**
 * Revaluation ("qayta baholash"): the shop's active products with their three prices. Prices
 * are typed in the table or set for the ticked rows with a rule (a percent, a markup over the
 * last purchase price, an amount, one price) and rounding, kept across pages and filters, and
 * saved at once as one batch. A product someone changed meanwhile is refused by the server and
 * marked here with its price now. The page mounts it once per shop (`key`), so another shop
 * starts clean and unsaved prices never move to it.
 */
export default function RevaluationView({ tenantId, categoryChoices, currency, setCurrency, showCost, showWholesale2 = false, onShowHistory }) {
  const columns = priceColumns(showWholesale2);
  const toast = useToast();
  const confirm = useConfirm();
  const [category, setCategory] = useState('');
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText.trim(), 300);
  const [inStock, setInStock] = useState(false);
  const [edits, setEdits] = useState({});
  const [tickState, setTickState] = useState({ key: '', ids: new Set() });
  const [rule, setRule] = useState({ field: 'price_recommended', method: 'percent', value: '', step: '0' });
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [problemIds, setProblemIds] = useState(() => new Set());

  const choices = categoryChoices(currency);
  const pickedCategory = choices.some(option => option.value === category) ? category : '';
  const params = useMemo(
    () => tableParams({ currency, category: pickedCategory, search, inStock }),
    [currency, pickedCategory, search, inStock],
  );
  const list = usePaginatedList(pricesApi.table, params, { tenantId, pageSize: PAGE_SIZE });
  const rows = list.items;
  // A new page or filter starts with nothing ticked.
  const tickKey = JSON.stringify([list.page, params]);
  const ticked = tickState.key === tickKey ? tickState.ids : NOTHING;
  const setTicked = ids => setTickState({ key: tickKey, ids });
  const editCount = Object.keys(edits).length;
  const methods = showCost ? BULK_METHODS : BULK_METHODS.filter(method => method.value !== 'markup');
  const roundings = ROUNDING[currency] || ROUNDING.UZS;

  useEffect(() => {
    if (!editCount) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editCount]);

  const type = (row, field, text) => {
    setEdits(current => editPrice(current, row, field, text));
    setSaved(null);
    setProblemIds(current => { if (!current.has(row.id)) return current; const next = new Set(current); next.delete(row.id); return next; });
  };
  const tick = (id, on) => { const next = new Set(ticked); if (on) next.add(id); else next.delete(id); setTicked(next); };
  const allTicked = rows.length > 0 && rows.every(row => ticked.has(row.id));
  const tickAll = on => setTicked(on ? new Set(rows.map(row => row.id)) : new Set());

  const onApply = () => {
    const chosen = rows.filter(row => ticked.has(row.id));
    if (!chosen.length) { toast.error('Avval jadvaldan tovarlarni belgilang.'); return; }
    if (rule.value === '' || numberInput(rule.value, { signed: rule.method !== 'exact' }) === '') {
      toast.error('Qiymatni kiriting.'); return;
    }
    const result = applyRule(edits, chosen, rule);
    setEdits(result.edits);
    setSaved(null);
    const label = (columns.find(column => column.field === rule.field) || columns[0]).label.toLowerCase();
    if (result.changed) toast.success(`${result.changed} ta tovarga ${label} hisoblandi. Tekshirib, “Saqlash”ni bosing.`);
    if (result.skipped.length) {
      const reason = rule.method === 'markup' ? 'asl narxi yo‘q' : 'narx noldan kam chiqdi';
      toast.error(`${result.skipped.length} ta tovar o‘zgarmadi (${reason}): ${result.skipped.slice(0, 3).join(', ')}${result.skipped.length > 3 ? '…' : ''}`);
    }
  };

  const onDiscard = async () => {
    const accepted = await confirm({
      title: 'O‘zgarishlarni bekor qilish',
      message: `${editCount} ta tovarga yozilgan yangi narxlar o‘chiriladi. Saqlangan narxlar o‘zgarmaydi.`,
      confirmText: 'Bekor qilish', cancelText: 'Orqaga', type: 'warning',
    });
    if (accepted) { setEdits({}); setProblemIds(new Set()); }
  };

  const onSave = async () => {
    if (saving || !editCount) return;
    const problems = editProblems(edits);
    if (problems.length) {
      setProblemIds(new Set(problems.map(problem => problem.id).filter(Boolean)));
      toast.error(problems[0].message + (problems.length > 1 ? ` (yana ${problems.length - 1} ta xato)` : ''));
      return;
    }
    const accepted = await confirm({
      title: 'Yangi narxlarni saqlash',
      message: `${editCount} ta tovar narxi o‘zgaradi. Kassa yangi narxlarni darhol ishlatadi; har bir o‘zgarish narx tarixiga yoziladi.`,
      confirmText: 'Saqlash', cancelText: 'Orqaga', type: 'info',
    });
    if (!accepted) return;
    setSaving(true);
    try {
      const result = await pricesApi.revalue(revaluePayload(edits, note));
      setEdits({});
      setNote('');
      setProblemIds(new Set());
      setSaved(result);
      toast.success(result.changed ? `${result.changed} ta tovar narxi saqlandi.` : 'Narxlar avvalgidek: o‘zgarish yo‘q.');
      list.refresh();
    } catch (error) {
      if (error.status === 409 && error.data?.conflicts) {
        setEdits(current => markConflicts(current, error.data.conflicts, error.data.current));
        setProblemIds(new Set(error.data.conflicts));
        list.refresh();
      }
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const conflictCount = Object.values(edits).filter(edit => edit.conflict).length;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <div className="price-filters">
          <Field label="Valyuta">
            <CustomSelect value={currency} onChange={value => setCurrency(String(value))} fullWidth aria-label="Valyuta"
              options={[{ value: 'UZS', label: 'UZS — so‘m' }, { value: 'USD', label: 'USD — dollar' }]} />
          </Field>
          <Field label="Kategoriya">
            <CustomSelect value={pickedCategory} onChange={value => setCategory(String(value))} fullWidth searchable aria-label="Kategoriya"
              options={[{ value: '', label: 'Barcha kategoriyalar' }, ...choices]} />
          </Field>
          <Field label="Qidiruv">
            <span style={{ position: 'relative', display: 'block' }}>
              <Search size={15} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="input-field" type="search" value={searchText} maxLength={100} aria-label="Tovar qidirish"
                placeholder="Nomi, SKU, kod yoki shtrix-kod" style={{ paddingLeft: 34, width: '100%' }}
                onChange={event => setSearchText(event.target.value)} />
            </span>
          </Field>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={inStock} onChange={event => setInStock(event.target.checked)} /> Faqat omborda bor tovarlar
        </label>
      </div>

      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 10 }} data-testid="price-bulk">
        <div style={{ fontWeight: 700 }}>Belgilangan tovarlarga birdan narx qo‘yish</div>
        <div className="price-bulk">
          <Field label="Qaysi narx">
            <CustomSelect value={rule.field} onChange={value => setRule({ ...rule, field: String(value) })} fullWidth aria-label="Qaysi narx"
              options={columns.map(column => ({ value: column.field, label: column.label }))} />
          </Field>
          <Field label="Usul">
            <CustomSelect value={methods.some(method => method.value === rule.method) ? rule.method : 'percent'} fullWidth aria-label="Usul"
              onChange={value => setRule({ ...rule, method: String(value) })}
              options={methods.map(method => ({ value: method.value, label: method.label }))} />
          </Field>
          <Field label={rule.method === 'amount' || rule.method === 'exact' ? `Qiymat (${currency})` : 'Foiz (%)'}>
            <input className="input-field" inputMode="decimal" value={rule.value} aria-label="Qiymat"
              placeholder={BULK_METHODS.find(method => method.value === rule.method)?.hint}
              onChange={event => setRule({ ...rule, value: event.target.value })} />
          </Field>
          <Field label="Yaxlitlash (yuqoriga)">
            <CustomSelect value={roundings.some(option => option.value === rule.step) ? rule.step : '0'} fullWidth aria-label="Yaxlitlash"
              onChange={value => setRule({ ...rule, step: String(value) })} options={roundings} />
          </Field>
          <button type="button" className="btn btn-primary" onClick={onApply} disabled={!ticked.size}>
            {ticked.size ? `${ticked.size} ta tovarga qo‘llash` : 'Tovarlarni belgilang'}
          </button>
        </div>
        <div className="price-meta">
          {BULK_METHODS.find(method => method.value === rule.method)?.hint}. Natija jadvalda ko‘rinadi; “Saqlash”ni bosmaguncha hech narsa o‘zgarmaydi.
        </div>
      </div>

      {saved?.changed > 0 && (
        <div className="glass-card" role="status" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{saved.changed} ta tovar narxi saqlandi{saved.unchanged ? `, ${saved.unchanged} tasi avvalgidek qoldi` : ''}.</span>
          <button type="button" className="btn btn-secondary" onClick={() => onShowHistory({ batch: saved.batch })}>
            <History size={16} aria-hidden="true" /> Narx tarixida ko‘rish
          </button>
        </div>
      )}

      {list.error && (
        <div className="glass-card" role="alert" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{list.error.message}</span>
          <button type="button" className="btn btn-secondary" onClick={list.refresh}><RefreshCw size={16} aria-hidden="true" /> Qayta urinish</button>
        </div>
      )}

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="data-table price-table" data-testid="price-table" aria-busy={list.loading}>
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input type="checkbox" aria-label="Sahifadagi hammasini belgilash" checked={allTicked}
                    onChange={event => tickAll(event.target.checked)} disabled={!rows.length} />
                </th>
                <th>Tovar</th>
                <th>Qoldiq</th>
                {showCost && <th>Asl narx</th>}
                {columns.map(column => <th key={column.field}>{column.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {list.loading && !rows.length && (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 28 }}><IlbiLoader size={36} inline /></td></tr>
              )}
              {!list.loading && !rows.length && !list.error && (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>Bu filtrlarga mos faol tovar yo‘q.</td></tr>
              )}
              {rows.map(row => {
                const edit = edits[row.id];
                const prices = effectivePrices(edits, row);
                return (
                  <tr key={row.id} className="price-row" data-conflict={edit?.conflict || undefined}
                    data-problem={problemIds.has(row.id) || undefined}>
                    <td>
                      <input type="checkbox" aria-label={`${rowName(row)}: belgilash`} checked={ticked.has(row.id)}
                        onChange={event => tick(row.id, event.target.checked)} />
                    </td>
                    <td>
                      <div className="price-product-name">{rowName(row)}</div>
                      <div className="price-meta">SKU {row.sku}{row.category_name ? ` · ${row.category_name}` : ''}</div>
                      {row.last_changed_at && <div className="price-meta">Narx o‘zgargan: {formatDateTime(row.last_changed_at)}</div>}
                      {edit?.conflict && (
                        <div className="price-meta" style={{ color: 'var(--accent-rose)', fontWeight: 600 }}>
                          Boshqa joyda o‘zgargan — hozirgi narxni tekshirib, qayta saqlang.
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatNumber(row.stock_quantity, 3)} {row.unit}</td>
                    {showCost && <td style={{ whiteSpace: 'nowrap' }}>{priceText(row.last_cost, row.currency)}</td>}
                    {columns.map(column => {
                      const changed = edit?.values[column.field] !== undefined;
                      return (
                        <td key={column.field}>
                          <PriceInput className="input-field price-input" data-edited={changed || undefined}
                            aria-label={`${rowName(row)}: ${column.label.toLowerCase()}`}
                            value={changed ? edit.values[column.field] : plain(row[column.field])}
                            onChange={(event, clean) => type(row, column.field, clean)} />
                          {changed && <div className="price-was">hozir {priceText(row[column.field], row.currency)}</div>}
                          {showCost && column.field === 'price_recommended' && <Markup price={prices.price_recommended} cost={row.last_cost} />}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {list.total > PAGE_SIZE && (
          <div style={{ padding: 12 }}>
            <Pagination currentPage={list.page} totalItems={list.total} pageSize={PAGE_SIZE} onPageChange={list.setPage} />
          </div>
        )}
      </div>

      {editCount > 0 && (
        <div className="glass-card price-save-bar" data-testid="price-save-bar">
          <div style={{ display: 'grid', gap: 2 }}>
            <strong>{editCount} ta tovar narxi o‘zgartirildi</strong>
            <span className="price-meta">
              {conflictCount ? `${conflictCount} tasi boshqa joyda o‘zgargan — tekshiring. ` : ''}
              Sahifa yoki filtr almashsa ham yozilganlar saqlanib turadi{editCount > MAX_REVALUE_LINES ? `; bir martada ${MAX_REVALUE_LINES} tagacha` : ''}.
            </span>
          </div>
          <input className="input-field" style={{ flex: '1 1 220px', maxWidth: 360 }} maxLength={255} value={note}
            aria-label="Izoh" placeholder="Izoh (masalan: ta’minotchi narxi oshdi)" onChange={event => setNote(event.target.value)} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onDiscard} disabled={saving}>Bekor qilish</button>
            <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving} aria-busy={saving}>
              {saving ? 'Saqlanmoqda…' : 'Saqlash'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
