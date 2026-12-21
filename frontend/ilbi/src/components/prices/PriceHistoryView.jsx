import { useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { pricesApi } from '../../api/client';
import IlbiLoader from '../common/IlbiLoader';
import CustomSelect from '../common/CustomSelect';
import DateRangeFilter from '../common/DateRangeFilter';
import ExcelExportButton from '../common/ExcelExportButton';
import Pagination from '../common/Pagination';
import { useDebouncedValue, usePaginatedList } from '../../hooks/usePaginatedList';
import { formatDateTime } from '../../utils/displayFormat';
import {
  priceColumns,
  SOURCES,
  changeDirection,
  changeText,
  historyFileName,
  historyParams,
  markupText,
  priceText,
  rowName,
} from '../../utils/prices';

const PAGE_SIZE = 50;

function Field({ label, children }) {
  return <label className="price-field"><span>{label}</span>{children}</label>;
}

function Change({ row, column }) {
  const before = row[`old_${column.history}`];
  const after = row[`new_${column.history}`];
  const moved = changeDirection(before, after) !== 0;
  return (
    <td style={{ whiteSpace: 'nowrap' }}>
      <span style={moved ? { fontWeight: 700, color: 'var(--text-primary)' } : { color: 'var(--text-secondary)' }}>
        {changeText(before, after, row.currency, { bare: true })}
      </span>
    </td>
  );
}

/**
 * Price history: every change of the sale prices (Sotuv narxi, Ulgurji 1, Ulgurji 2 with its permission) (a new product, an edit, a revaluation,
 * an intake, a file import), newest first, with filters and, for the owner, the same rows in
 * Excel. `variant` and `batch` come from a link (a product's card, a saved revaluation).
 */
export default function PriceHistoryView({ tenantId, categoryChoices, showCost, showWholesale2 = false, scope, onScope }) {
  const columns = priceColumns(showWholesale2);
  const [range, setRange] = useState({ dateFrom: '', dateTo: '', preset: 'all' });
  const [source, setSource] = useState('');
  const [category, setCategory] = useState('');
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText.trim(), 300);
  const choices = categoryChoices('');
  const pickedCategory = choices.some(option => option.value === category) ? category : '';
  const params = useMemo(
    () => historyParams({ range, source, search, category: pickedCategory, variant: scope.variant, batch: scope.batch }),
    [range, source, search, pickedCategory, scope.variant, scope.batch],
  );
  const list = usePaginatedList(pricesApi.history, params, { tenantId, pageSize: PAGE_SIZE });
  const rows = list.items;
  const variantName = scope.variant && rows.length ? rowName(rows[0]) : '';

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <DateRangeFilter value={range} preset={range.preset} allowAll label="Davr"
          onChange={(picked, { preset }) => setRange({ dateFrom: picked.dateFrom, dateTo: picked.dateTo, preset })} />
        <div className="price-filters">
          <Field label="Manba">
            <CustomSelect value={source} onChange={value => setSource(String(value))} fullWidth aria-label="Manba" options={SOURCES} />
          </Field>
          <Field label="Kategoriya">
            <CustomSelect value={pickedCategory} onChange={value => setCategory(String(value))} fullWidth searchable aria-label="Kategoriya"
              options={[{ value: '', label: 'Barcha kategoriyalar' }, ...choices]} />
          </Field>
          <Field label="Qidiruv">
            <span style={{ position: 'relative', display: 'block' }}>
              <Search size={15} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="input-field" type="search" value={searchText} maxLength={100} aria-label="Tarixdan qidirish"
                placeholder="Tovar, SKU, shtrix-kod yoki hujjat raqami" style={{ paddingLeft: 34, width: '100%' }}
                onChange={event => setSearchText(event.target.value)} />
            </span>
          </Field>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {scope.variant && (
              <span className="price-chip" data-testid="price-scope-variant">
                Bitta tovar{variantName ? `: ${variantName}` : ''}
                <button type="button" aria-label="Bitta tovar filtrini olib tashlash" onClick={() => onScope({ variant: '' })}><X size={14} /></button>
              </span>
            )}
            {scope.batch && (
              <span className="price-chip" data-testid="price-scope-batch">
                Bitta saqlash (qayta baholash, kirim yoki import)
                <button type="button" aria-label="Bitta saqlash filtrini olib tashlash" onClick={() => onScope({ batch: '' })}><X size={14} /></button>
              </span>
            )}
          </div>
          <ExcelExportButton endpoint="/catalog/prices/history/export/" params={params} filename={historyFileName(range)}
            title="Joriy filtrlarga mos narx o‘zgarishlarini Excelga yuklash" />
        </div>
      </div>

      {list.error && (
        <div className="glass-card" role="alert" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{list.error.message}</span>
          <button type="button" className="btn btn-secondary" onClick={list.refresh}><RefreshCw size={16} aria-hidden="true" /> Qayta urinish</button>
        </div>
      )}

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="data-table price-table" data-testid="price-history" aria-busy={list.loading}>
            <thead>
              <tr>
                <th>Vaqt</th>
                <th>Tovar</th>
                <th>Manba</th>
                {columns.map(column => <th key={column.field}>{column.short}</th>)}
                {showCost && <th>Asl narx</th>}
                <th>Xodim</th>
              </tr>
            </thead>
            <tbody>
              {list.loading && !rows.length && (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 28 }}><IlbiLoader size={36} inline /></td></tr>
              )}
              {!list.loading && !rows.length && !list.error && (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>Bu filtrlarga mos narx o‘zgarishi yo‘q.</td></tr>
              )}
              {rows.map(row => (
                <tr key={row.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(row.changed_at)}</td>
                  <td>
                    <div className="price-product-name">{rowName(row)}</div>
                    <div className="price-meta">SKU {row.sku} · {row.currency}</div>
                  </td>
                  <td>
                    <span className="price-source">{row.source_label}</span>
                    {row.reference && <div className="price-meta">{row.reference}</div>}
                    {row.note && <div className="price-meta" title={row.note}>{row.note}</div>}
                  </td>
                  {columns.map(column => <Change key={column.field} row={row} column={column} />)}
                  {showCost && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {priceText(row.cost_price, row.currency, { bare: true })}
                      {row.markup !== null && row.markup !== undefined && (
                        <div className="price-markup" data-tone={Number(row.markup) < 0 ? 'danger' : 'ok'}>
                          ustama {markupText(row.new_recommended, row.cost_price)}
                        </div>
                      )}
                    </td>
                  )}
                  <td>{row.changed_by_name || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.total > PAGE_SIZE && (
          <div style={{ padding: 12 }}>
            <Pagination currentPage={list.page} totalItems={list.total} pageSize={PAGE_SIZE} onPageChange={list.setPage} />
          </div>
        )}
      </div>
    </div>
  );
}
