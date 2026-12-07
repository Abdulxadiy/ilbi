import { useState } from 'react';
import { FilePlus2, FileSpreadsheet, Settings2, SlidersHorizontal } from 'lucide-react';
import { Figure, Panel, ReportTable, SummaryCard } from '../reports/ReportParts';
import { formatMoney, formatNumber } from '../../utils/displayFormat';
import { percentText } from '../../utils/periodReport';
import {
  BASIS_LABELS,
  STABILITY_LABELS,
  STATE_LABELS,
  STATE_TONES,
  countText,
  dayText,
  daysText,
  estimateText,
  quantityText,
  rowsBySupplier,
} from '../../utils/stockAnalysis';
import './StockAnalysis.css';

const PAGE = 200;

function Product({ row }) {
  return (
    <div className="stock-product-name">
      {row.name}
      <div className="stock-product-meta">
        {[row.category, row.sku && `SKU ${row.sku}`, row.archived && 'arxivda'].filter(Boolean).join(' · ')}
      </div>
    </div>
  );
}

/** A counted amount, or with `estimate` a worked-out one (an average, a norm, a lost or excess amount). */
function Quantity({ value, unit, strong = false, estimate = false }) {
  return (
    <span style={{ fontWeight: strong ? 700 : undefined, color: Number(value) < 0 ? 'var(--danger, #b91c1c)' : undefined }}>
      {estimate ? estimateText(value, unit) : quantityText(value, unit)}
    </span>
  );
}

function Money({ value, currency }) {
  if (value === null || value === undefined) return <span style={{ color: 'var(--text-muted)' }} title="Kirim narxi yo‘q">—</span>;
  return <Figure value={value} currency={currency} />;
}

function State({ state }) {
  return <span className="stock-state" data-tone={STATE_TONES[state]}>{STATE_LABELS[state]}</span>;
}

function NormButton({ row, onNorm }) {
  if (!onNorm) return null;
  return (
    <button type="button" className="stock-icon-button" onClick={() => onNorm(row.product_variant_id)}
      title="Minimal qoldiq va yetkazib berish kunlari" aria-label={`${row.name}: me’yor`}>
      <SlidersHorizontal size={15} aria-hidden="true" />
    </button>
  );
}

/** Long lists show 200 rows at a time; the Excel file always has every row. */
function useShown(rows) {
  const [limit, setLimit] = useState(PAGE);
  return { shown: rows.slice(0, limit), more: rows.length > limit ? () => setLimit(value => value + PAGE) : null };
}

function MoreRows({ more, shown, total, rowsTotal }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px', fontSize: 12, color: 'var(--text-muted)' }}>
      <span>
        Ko‘rsatildi: {formatNumber(shown, 0)} / {formatNumber(rowsTotal ?? total, 0)}
        {rowsTotal > total && ' · ekranda birinchi 1000 ta, Excel faylida hammasi'}
      </span>
      {more && <button type="button" className="btn btn-secondary" style={{ padding: '4px 12px' }} onClick={more}>Yana ko‘rsatish</button>}
    </div>
  );
}

function Cards({ children }) {
  return <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>{children}</div>;
}

function CountCard({ title, value, note, tone }) {
  return (
    <div className="glass-card" style={{ padding: 16, display: 'grid', gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>{title}</span>
      <strong style={{ fontSize: 22, lineHeight: 1.2, color: tone || 'var(--text-primary)' }}>{value}</strong>
      {note && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{note}</span>}
    </div>
  );
}

const unitsText = list => (list?.length ? list.map(item => quantityText(item.quantity ?? item.closing, item.unit)).join(' · ') : '0');

/** "782 dona" or "474 dona, 46,5 kg": a moved amount per unit, leaving out units that did not move. */
const movedText = (byUnit, key) => {
  const moved = (byUnit || []).filter(item => Number(item[key]));
  return moved.length ? moved.map(item => quantityText(item[key], item.unit)).join(', ') : '0';
};

// ---------------------------------------------------------------- reorder

export function ReorderView({ report, onNorm, onSettings, onDraft, canDraft, drafting, onSupplierExcel, exporting }) {
  const { money, suppliers, totals, rule, currency } = report;
  const groups = suppliers ? rowsBySupplier(report.rows, report.groups) : [{ supplier: '', supplier_label: '', rows: report.rows }];
  const { shown, more } = useShown(report.rows);
  const visible = new Set(shown.map(row => row.product_variant_id));
  const columns = 8 + (money ? 1 : 0);
  // Without the supplier right there are no groups: one draft for every product to order.
  const draftAll = canDraft && !suppliers && totals.to_order > 0;
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="reorder-report">
      <Cards>
        <CountCard title="Buyurtma kerak" value={countText(totals.to_order, 'tovar')} note={`Ro‘yxatda ${formatNumber(totals.products, 0)} ta tovar`} />
        <CountCard title="Tugagan" value={countText(totals.out_of_stock, 'tovar')} tone={totals.out_of_stock ? 'var(--accent-rose)' : undefined} note="Omborda qolmagan" />
        <CountCard title="Shoshilinch" value={countText(totals.urgent, 'tovar')} tone={totals.urgent ? 'var(--accent-rose)' : undefined} note="Qoldiq yetkazib berishgacha yetmaydi" />
        {money && (
          <SummaryCard title="Buyurtma summasi" value={totals.order_sum} currency={currency}
            note={totals.unpriced ? `${totals.unpriced} ta tovarning kirim narxi yo‘q` : 'Oxirgi kirim narxlarida'} />
        )}
      </Cards>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
        <span style={{ color: 'var(--text-secondary)' }}>
          O‘rtacha sotuv: {dayText(rule.history_from)} – {dayText(rule.history_to)} ({rule.history_days} kun) · yetkazib berish {rule.lead_days} kun · buyurtma {rule.cover_days} kunga
        </span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {draftAll && (
            <button type="button" className="btn btn-secondary" style={{ padding: '4px 12px' }} disabled={drafting}
              onClick={() => onDraft({ supplier: '', supplier_label: '', supplier_id: null })}>
              <FilePlus2 size={15} aria-hidden="true" /> Kirim qoralamasi
            </button>
          )}
          <button type="button" className="btn btn-secondary" style={{ padding: '4px 12px' }} onClick={onSettings}>
            <Settings2 size={15} aria-hidden="true" /> Sozlash
          </button>
        </span>
      </div>
      {report.warning && <div className="glass-card" role="note" style={{ padding: '10px 16px', fontSize: 13, color: 'var(--accent-amber)' }}>{report.warning}</div>}
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="data-table" style={{ width: '100%', minWidth: money ? 960 : 860 }} data-testid="reorder-table">
            <thead>
              <tr>
                <th>Tovar</th>
                <th style={{ textAlign: 'right' }}>Qoldiq</th>
                <th style={{ textAlign: 'right' }}>Kunlik o‘rtacha</th>
                <th style={{ textAlign: 'right' }} title="Qoldiq necha kunga yetadi va buyurtma necha kunda keladi">Yetadi / keladi</th>
                <th style={{ textAlign: 'right' }}>Norma</th>
                <th style={{ textAlign: 'right' }}>Buyurtma</th>
                <th>Holat</th>
                {money && <th style={{ textAlign: 'right' }}>Summa</th>}
                <th aria-label="Amallar" />
              </tr>
            </thead>
            <tbody>
              {!report.rows.length && (
                <tr><td colSpan={columns} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                  Hozir hech narsa buyurtma qilish shart emas. “Hammasini ko‘rsatish” bilan sotilayotgan barcha tovarlarni ko‘ring.
                </td></tr>
              )}
              {groups.map(group => {
                const groupRows = group.rows.filter(row => visible.has(row.product_variant_id));
                if (!groupRows.length) return null;
                const ordered = group.rows.filter(row => Number(row.order) > 0);
                return [
                  suppliers && (
                    <tr key={`group-${group.supplier}`} className="stock-group-row" data-testid="reorder-group">
                      <td colSpan={columns}>
                        {/* Stays in view while a narrow screen scrolls the table sideways. */}
                        <div className="stock-group-head">
                          <span>
                            <strong>{group.supplier_label}</strong>
                            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                              {' '}· {countText(ordered.length, 'tovar buyurtmaga')}
                              {money && group.order_sum !== undefined ? ` · ${formatMoney(group.order_sum, currency)}` : ''}
                            </span>
                          </span>
                          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {onSupplierExcel && (
                              <button type="button" className="btn btn-secondary" style={{ padding: '4px 12px' }}
                                disabled={Boolean(exporting)} onClick={() => onSupplierExcel(group)}
                                aria-label={`${group.supplier_label}: buyurtma Excel fayli`}>
                                <FileSpreadsheet size={15} aria-hidden="true" /> {exporting === `supplier:${group.supplier}` ? 'Tayyorlanmoqda...' : 'Excel'}
                              </button>
                            )}
                            {canDraft && ordered.length > 0 && (
                              <button type="button" className="btn btn-secondary" style={{ padding: '4px 12px' }} disabled={drafting}
                                onClick={() => onDraft(group)}>
                                <FilePlus2 size={15} aria-hidden="true" /> Kirim qoralamasi
                              </button>
                            )}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ),
                  ...groupRows.map(row => (
                    <tr key={row.product_variant_id} data-testid="reorder-row">
                      <td><Product row={row} /></td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><Quantity value={row.stock} unit={row.unit} /></td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{estimateText(row.average, row.unit)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {daysText(row.days_left)}
                        <div className="stock-product-meta" title={row.own_lead_days === null ? 'Do‘kon sozlamasi' : 'Tovarning o‘z yetkazib berish muddati'}>
                          keladi {row.lead_days} kunda{row.own_lead_days === null ? '' : ' (o‘zi)'}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {estimateText(row.norm, row.unit)}
                        {row.min_quantity !== null && <div className="stock-product-meta">min {quantityText(row.min_quantity)}</div>}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><Quantity value={row.order} unit={row.unit} strong /></td>
                      <td><State state={row.state} /></td>
                      {money && <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><Money value={row.order_sum} currency={currency} /></td>}
                      <td style={{ textAlign: 'center' }}><NormButton row={row} onNorm={onNorm} /></td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
        <MoreRows more={more} shown={shown.length} total={report.rows.length} rowsTotal={report.rows_total} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- stock on a date and movements

// Movements most shops rarely have. A column that is zero in every row only widens the table, so the
// screen leaves it out and says so; the Excel file keeps every column.
const RARE_MOVES = new Set(['customer_returns', 'supplier_returns', 'write_offs', 'adjustments', 'transfers', 'bundles']);

export function BalanceView({ report, mode }) {
  const { money, totals, currency } = report;
  const { shown, more } = useShown(report.rows);
  const single = mode === 'date';
  const q = (key, label) => ({ key, label, align: 'right', render: row => <Quantity value={row[key]} unit={row.unit} /> });
  const moves = [
    q('opening', 'Davr boshida'), q('intake', 'Kirim'), q('customer_returns', 'Mijoz qaytardi'), q('sold', 'Sotildi'),
    q('supplier_returns', 'Ta’minotchiga'), q('write_offs', 'Hisobdan chiq.'), q('adjustments', 'Tuzatish'),
    q('transfers', 'Do‘konlararo'), q('bundles', 'To‘plam'),
  ];
  const quiet = single ? [] : moves.filter(column => RARE_MOVES.has(column.key) && report.rows.every(row => !Number(row[column.key])));
  const shownMoves = moves.filter(column => !quiet.includes(column));
  const columns = [
    { key: 'name', label: 'Tovar', wrap: true, render: row => <Product row={row} /> },
    ...(single
      ? [{ key: 'closing', label: 'Qoldiq', align: 'right', render: row => <Quantity value={row.closing} unit={row.unit} strong /> }]
      : [
        ...shownMoves,
        { key: 'closing', label: 'Davr oxirida', align: 'right', render: row => <Quantity value={row.closing} unit={row.unit} strong /> },
      ]),
    ...(money ? [
      { key: 'unit_cost', label: 'Tannarx', align: 'right', render: row => <Money value={row.unit_cost} currency={currency} /> },
      { key: 'closing_value', label: single ? 'Tannarxda' : 'Oxirida, tannarxda', align: 'right', render: row => <Money value={row.closing_value} currency={currency} />, total: formatNumber(totals.closing_value) },
      { key: 'sale_value', label: 'Sotuv narxida', align: 'right', render: row => <Money value={row.sale_value} currency={currency} />, total: formatNumber(totals.sale_value) },
    ] : []),
  ];
  const day = dayText(report.date_to);
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="balance-report">
      <Cards>
        <CountCard title={single ? `Qoldiq, ${day}` : `Davr oxirida, ${day}`} value={unitsText(totals.by_unit.map(item => ({ unit: item.unit, quantity: item.closing })))}
          note={countText(totals.products, 'tovar')} />
        {!single && (
          <CountCard title={`Davr boshida, ${dayText(report.date_from)}`} value={unitsText(totals.by_unit.map(item => ({ unit: item.unit, quantity: item.opening })))}
            note={`Kirim: ${movedText(totals.by_unit, 'intake')} · sotildi: ${movedText(totals.by_unit, 'sold')}`} />
        )}
        {money && <SummaryCard title="Tannarxda" value={totals.closing_value} currency={currency}
          note={single ? `${day} oxiridagi qoldiq` : `Davr boshida ${formatMoney(totals.opening_value, currency)}`} />}
        {money && <SummaryCard title="Sotuv narxida" value={totals.sale_value} currency={currency} note="Bugungi tavsiya etilgan narx bilan" />}
      </Cards>
      <Panel title={single ? `${day} oxiridagi qoldiq` : `${dayText(report.date_from)} – ${day} harakati`} testId="balance-panel">
        <ReportTable columns={columns} rows={shown.map(row => ({ ...row, key: row.product_variant_id }))}
          minWidth={single ? 640 : 220 + (shownMoves.length + 1) * 90 + (money ? 320 : 0)}
          empty="Bu filtrlarda qoldiq ham, harakat ham yo‘q." totalsLabel={money ? `Jami · ${currency}` : null} testId="balance-table" />
        {quiet.length > 0 && report.rows.length > 0 && (
          <div style={{ padding: '10px 16px 0', fontSize: 12, color: 'var(--text-muted)' }} data-testid="balance-quiet-columns">
            Bu davrda harakat bo‘lmagan ustunlar ko‘rsatilmadi: {quiet.map(column => column.label).join(', ')}. Excel faylida hammasi bor.
          </div>
        )}
        <MoreRows more={more} shown={shown.length} total={report.rows.length} rowsTotal={report.rows_total} />
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- ABC

export function AbcView({ report }) {
  const { money, summary, currency } = report;
  const metrics = [
    { key: 'quantity', label: 'Soni' },
    ...(money ? [{ key: 'revenue', label: 'Savdo' }, { key: 'profit', label: 'Foyda' }] : []),
  ];
  const [metric, setMetric] = useState(money ? 'revenue' : 'quantity');
  const [only, setOnly] = useState('');
  const rows = only ? report.rows.filter(row => row[`class_${metric}`] === only) : report.rows;
  const { shown, more } = useShown(rows);
  const windowLabel = index => {
    const window = report.windows[index];
    return `${dayText(window.date_from).slice(0, 5)}–${dayText(window.date_to).slice(0, 5)}`;
  };
  // One cell with a badge per measure (count, revenue, profit), each named on hover.
  const classes = row => (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      {metrics.map(item => (
        <span key={item.key} className="stock-class" data-class={row[`class_${item.key}`]} title={`${item.label} bo‘yicha`}
          aria-label={`${item.label} bo‘yicha ${row[`class_${item.key}`]}`}>
          {row[`class_${item.key}`]}
        </span>
      ))}
    </span>
  );
  const columns = [
    { key: 'name', label: 'Tovar', wrap: true, render: row => <Product row={row} /> },
    ...report.windows.map((_, index) => ({ key: `w${index}`, label: windowLabel(index), align: 'right', render: row => quantityText(row.windows[index].quantity) })),
    { key: 'quantity', label: 'Jami soni', align: 'right', render: row => <Quantity value={row.quantity} unit={row.unit} strong /> },
    ...(money ? [
      { key: 'revenue', label: 'Savdo', align: 'right', render: row => <Figure value={row.revenue} currency={currency} /> },
      { key: 'profit', label: 'Foyda', align: 'right', render: row => <Figure value={row.profit} currency={currency} /> },
    ] : []),
    {
      key: 'classes',
      label: money ? (
        <span style={{ display: 'inline-grid', justifyItems: 'center', lineHeight: 1.25 }}>
          Sinf <span className="stock-product-meta" style={{ fontWeight: 500 }}>soni · savdo · foyda</span>
        </span>
      ) : 'Sinf',
      align: 'center',
      render: classes,
    },
    { key: 'stability', label: 'Barqarorlik', render: row => STABILITY_LABELS[row.stability.class] },
    // The stock and how long it lasts share a cell, so the table fits a laptop screen.
    {
      key: 'stock', label: 'Qoldiq / yetadi', align: 'right', render: row => (
        <>
          <Quantity value={row.stock} unit={row.unit} />
          {Number(row.stock) > 0 && row.stock_days !== null && row.stock_days !== undefined && row.stock_days !== '' && (
            <div className="stock-product-meta">{daysText(row.stock_days)}ga yetadi</div>
          )}
        </>
      ),
    },
  ];
  const chosen = summary[metric];
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="abc-report">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div role="radiogroup" aria-label="Qaysi ko‘rsatkich bo‘yicha" style={{ display: 'flex', gap: 6 }}>
          {metrics.map(item => (
            <button key={item.key} type="button" role="radio" aria-checked={metric === item.key}
              className={metric === item.key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 12px' }}
              onClick={() => setMetric(item.key)}>
              {item.label} bo‘yicha
            </button>
          ))}
        </div>
      </div>
      <Cards>
        {['A', 'B', 'C'].map(name => (
          <button key={name} type="button" className="glass-card" aria-pressed={only === name}
            onClick={() => setOnly(value => (value === name ? '' : name))}
            style={{ padding: 16, display: 'grid', gap: 6, textAlign: 'left', cursor: 'pointer', outline: only === name ? '2px solid var(--primary)' : undefined, border: 'none', font: 'inherit', color: 'inherit' }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>
              <span className="stock-class" data-class={name}>{name}</span> sinf
            </span>
            <strong style={{ fontSize: 22 }}>{countText(chosen[name].products, 'tovar')}</strong>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{percentText(chosen[name].share)} ulush · bosib faqat shularni ko‘ring</span>
          </button>
        ))}
      </Cards>
      <Panel title={`ABC: ${dayText(report.windows[0].date_from)} – ${dayText(report.date_to)}`} note={only ? `Faqat ${only} sinf` : null} testId="abc-panel">
        <ReportTable columns={columns} rows={shown.map(row => ({ ...row, key: row.product_variant_id }))} minWidth={money ? 1000 : 820}
          empty="Bu 90 kunda sotuv bo‘lmagan." testId="abc-table" />
        <MoreRows more={more} shown={shown.length} total={rows.length} rowsTotal={only ? rows.length : report.rows_total} />
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- out of stock

export function OutOfStockView({ report }) {
  const { money, totals, currency } = report;
  const { shown, more } = useShown(report.rows);
  const columns = [
    { key: 'name', label: 'Tovar', wrap: true, render: row => <Product row={row} /> },
    {
      key: 'out_days', label: 'Tugagan kunlar', align: 'right',
      render: row => <><strong>{row.out_days} kun</strong><div className="stock-product-meta">bor edi: {row.in_stock_days} kun</div></>,
    },
    { key: 'sold', label: 'Sotildi', align: 'right', render: row => quantityText(row.sold, row.unit) },
    { key: 'average', label: 'Kunlik o‘rtacha', align: 'right', render: row => <span title={BASIS_LABELS[row.average_basis]}>{estimateText(row.average, row.unit)}{row.average_basis === 'before' ? '*' : ''}</span> },
    { key: 'lost_quantity', label: 'Yo‘qotilgan miqdor', align: 'right', render: row => <Quantity value={row.lost_quantity} unit={row.unit} strong estimate /> },
    ...(money ? [
      { key: 'lost_revenue', label: 'Yo‘qotilgan savdo', align: 'right', render: row => <Figure value={row.lost_revenue} currency={currency} />, total: formatNumber(totals.lost_revenue) },
      { key: 'lost_profit', label: 'Yo‘qotilgan foyda', align: 'right', render: row => <Figure value={row.lost_profit} currency={currency} />, total: formatNumber(totals.lost_profit) },
    ] : []),
    { key: 'out_now', label: 'Hozir', render: row => (row.out_now ? <State state="out" /> : <span className="stock-state" data-tone="ok">Bor</span>) },
  ];
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="oos-report">
      <Cards>
        <CountCard title="Tugab qolgan tovarlar" value={countText(totals.products, 'tovar')} note={`Jami ${formatNumber(totals.out_days, 0)} kun tovarsiz`} />
        <CountCard title="Hozir ham yo‘q" value={countText(totals.out_now, 'tovar')} tone={totals.out_now ? 'var(--accent-rose)' : undefined} note="Bugungi qoldiq 0" />
        {money && <SummaryCard title="Yo‘qotilgan savdo" value={totals.lost_revenue} currency={currency} note="Tovar bo‘lganda sotilishi mumkin edi" tone="var(--accent-rose)" />}
        {money && <SummaryCard title="Yo‘qotilgan foyda" value={totals.lost_profit} currency={currency} note="Shu savdodan yalpi foyda" tone="var(--accent-rose)" />}
      </Cards>
      <Panel title={`${dayText(report.date_from)} – ${dayText(report.date_to)}`} note="* o‘rtacha davrdan oldingi 90 kun bo‘yicha" testId="oos-panel">
        <ReportTable columns={columns} rows={shown.map(row => ({ ...row, key: row.product_variant_id }))} minWidth={money ? 980 : 760}
          empty="Bu davrda sotiladigan tovarlar tugab qolmagan." totalsLabel={money ? `Jami · ${currency}` : null} testId="oos-table" />
        <MoreRows more={more} shown={shown.length} total={report.rows.length} rowsTotal={report.rows_total} />
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- frozen money

export function FrozenView({ report, onNorm, onSettings }) {
  const { money, totals, currency, rule } = report;
  const { shown, more } = useShown(report.rows);
  const columns = [
    { key: 'name', label: 'Tovar', wrap: true, render: row => <Product row={row} /> },
    { key: 'stock', label: 'Qoldiq', align: 'right', render: row => <Quantity value={row.stock} unit={row.unit} /> },
    { key: 'average', label: 'Kunlik o‘rtacha', align: 'right', render: row => estimateText(row.average, row.unit) },
    { key: 'norm', label: 'Norma', align: 'right', render: row => estimateText(row.norm, row.unit) },
    { key: 'excess', label: 'Ortiqcha', align: 'right', render: row => <Quantity value={row.excess} unit={row.unit} strong estimate /> },
    { key: 'excess_days', label: 'Ortiqcha yetadi', align: 'right', render: row => (row.excess_days === null ? 'sotilmayapti' : daysText(row.excess_days)) },
    { key: 'share', label: 'Ortiqcha ulushi', align: 'right', render: row => percentText(row.share) },
    ...(money ? [
      { key: 'frozen', label: 'Muzlagan summa', align: 'right', render: row => <Money value={row.frozen} currency={currency} />, total: formatNumber(totals.frozen) },
    ] : []),
    ...(onNorm ? [{ key: 'norm-button', label: '', align: 'center', render: row => <NormButton row={row} onNorm={onNorm} /> }] : []),
  ];
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="frozen-report">
      <Cards>
        {money && <SummaryCard title="Muzlagan mablag‘" value={totals.frozen} currency={currency} tone="var(--accent-amber)"
          note={`${percentText(totals.share)} butun ombor qoldig‘idan`} />}
        {money && <SummaryCard title="Butun ombor tannarxda" value={totals.stock_value} currency={currency} note="Qolgan partiyalar tannarxida" />}
        <CountCard title="Normadan ortiq tovarlar" value={countText(totals.products, 'tovar')}
          note={totals.excess_by_unit?.length ? totals.excess_by_unit.map(item => estimateText(item.quantity, item.unit)).join(' · ') : '0'} />
      </Cards>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
        <span style={{ color: 'var(--text-secondary)' }}>
          Norma: oxirgi {rule.history_days} kunlik sotuv × ({rule.lead_days} kun yetkazib berish + {rule.cover_days} kun), minimal qoldiqdan kam emas
        </span>
        <button type="button" className="btn btn-secondary" style={{ padding: '4px 12px' }} onClick={onSettings}>
          <Settings2 size={15} aria-hidden="true" /> Sozlash
        </button>
      </div>
      <Panel title="Normadan ortiq qoldiq" testId="frozen-panel">
        <ReportTable columns={columns} rows={shown.map(row => ({ ...row, key: row.product_variant_id }))} minWidth={money ? 1040 : 920}
          empty="Normadan ortiq qoldiq yo‘q." totalsLabel={money ? `Jami · ${currency}` : null} testId="frozen-table" />
        <MoreRows more={more} shown={shown.length} total={report.rows.length} rowsTotal={report.rows_total} />
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- unsold

export function UnsoldView({ report }) {
  const { money, totals, currency } = report;
  const { shown, more } = useShown(report.rows);
  const columns = [
    { key: 'name', label: 'Tovar', wrap: true, render: row => <Product row={row} /> },
    { key: 'stock', label: 'Qoldiq', align: 'right', render: row => <Quantity value={row.stock} unit={row.unit} /> },
    { key: 'last_sale', label: 'Oxirgi sotuv', render: row => (row.never_sold ? <span className="stock-state" data-tone="danger">Hech sotilmagan</span> : dayText(row.last_sale)) },
    { key: 'days_without_sale', label: 'Sotilmagan', align: 'right', render: row => <strong>{row.days_without_sale === null ? '—' : `${row.days_without_sale} kun`}</strong> },
    { key: 'last_intake', label: 'Oxirgi kirim', render: row => (row.last_intake ? `${dayText(row.last_intake)} · ${quantityText(row.last_intake_quantity, row.unit)}` : '—') },
    { key: 'last_count', label: 'Oxirgi inventarizatsiya', render: row => (row.last_count ? `${dayText(row.last_count)} (${row.days_since_count} kun oldin)` : 'Sanalmagan') },
    ...(money ? [{ key: 'value', label: 'Qiymati', align: 'right', render: row => <Money value={row.value} currency={currency} />, total: formatNumber(totals.value) }] : []),
  ];
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="unsold-report">
      <Cards>
        <CountCard title={`${report.days}+ kun sotilmagan`} value={countText(totals.products, 'tovar')} note={unitsText(totals.stock_by_unit)} />
        <CountCard title="Hech sotilmagan" value={countText(totals.never_sold, 'tovar')} tone={totals.never_sold ? 'var(--accent-rose)' : undefined} note="Kirim qilingan, lekin bir marta ham sotilmagan" />
        {money && <SummaryCard title="Turib qolgan qoldiq qiymati" value={totals.value} currency={currency} tone="var(--accent-amber)"
          note={totals.unpriced ? `${totals.unpriced} ta tovarning kirim narxi yo‘q` : 'Tannarxda'} />}
      </Cards>
      <Panel title={`Omborda bor, ${report.days} kun va undan ko‘p sotilmagan`} testId="unsold-panel">
        <ReportTable columns={columns} rows={shown.map(row => ({ ...row, key: row.product_variant_id }))} minWidth={money ? 1040 : 920}
          empty="Uzoq sotilmay turgan tovar yo‘q." totalsLabel={money ? `Jami · ${currency}` : null} testId="unsold-table" />
        <MoreRows more={more} shown={shown.length} total={report.rows.length} rowsTotal={report.rows_total} />
      </Panel>
    </div>
  );
}
