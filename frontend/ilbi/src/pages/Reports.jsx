import { useEffect, useState } from 'react';
import { FileSpreadsheet, Info } from 'lucide-react';
import { analyticsApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import IlbiLoader from '../components/common/IlbiLoader';
import { usePermission } from '../components/inventory/documents/usePermission';
import { downloadFile } from '../utils/downloadFile';
import { formatDate, formatMoney, formatNumber, shopDayKey, weekdayName } from '../utils/displayFormat';
import {
  COLUMN_GROUPS,
  PERIOD_PRESETS,
  REPORT_COLUMNS,
  activeDays,
  periodProblem,
  presetOf,
  presetRange,
  reportFileName,
} from '../utils/dailySummary';

const dayDate = key => formatDate(`${key}T12:00:00Z`);

function Figure({ value, currency, count = false }) {
  const number = Number(value);
  if (!number) return <span style={{ color: 'var(--text-muted)' }}>0</span>;
  // Som are shown whole unless they have tiyin; dollars always with cents.
  const text = count ? formatNumber(number, 0) : formatNumber(number, 2, currency === 'USD' ? 2 : 0);
  return <span style={number < 0 ? { color: 'var(--danger, #b91c1c)' } : undefined}>{text}</span>;
}

function SummaryCard({ title, value, currency, note, tone }) {
  const negative = Number(value) < 0;
  return (
    <div className="glass-card" style={{ padding: 16, display: 'grid', gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>{title}</span>
      <strong style={{ fontSize: 22, lineHeight: 1.2, color: negative ? 'var(--danger, #b91c1c)' : tone || 'var(--text-primary)', overflowWrap: 'anywhere' }}>
        {formatMoney(value, currency)}
      </strong>
      {note && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{note}</span>}
    </div>
  );
}

function DailyTable({ report, days }) {
  const sticky = { position: 'sticky', left: 0, zIndex: 1, background: 'var(--bg-card)' };
  return (
    <div className="table-responsive">
      <table className="data-table" style={{ width: '100%', minWidth: 1320 }} data-testid="daily-summary-table">
        <thead>
          <tr>
            <th rowSpan={2} style={{ ...sticky, zIndex: 2, verticalAlign: 'bottom' }}>Sana</th>
            {COLUMN_GROUPS.map(group => (
              <th key={group.title} colSpan={group.columns.length} style={{ textAlign: 'center', borderLeft: '1px solid var(--border-subtle)' }}>
                {group.title}
              </th>
            ))}
          </tr>
          <tr>
            {COLUMN_GROUPS.map(group => group.columns.map((column, index) => (
              <th key={column.key} style={{ textAlign: 'right', whiteSpace: 'normal', minWidth: 84, borderLeft: index === 0 ? '1px solid var(--border-subtle)' : undefined }}>
                {column.label}
              </th>
            )))}
          </tr>
        </thead>
        <tbody>
          {!days.length && (
            <tr><td colSpan={REPORT_COLUMNS.length + 1} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
              Bu davrda hech narsa bo‘lmagan.
            </td></tr>
          )}
          {days.map(day => (
            <tr key={day.date}>
              <td style={{ ...sticky, whiteSpace: 'nowrap' }}>
                <strong>{dayDate(day.date)}</strong>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{weekdayName(day.date)}</div>
              </td>
              {REPORT_COLUMNS.map(column => (
                <td key={column.key} style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: column.strong ? 700 : undefined }}>
                  <Figure value={day[column.key]} currency={report.currency} count={column.count} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ background: 'var(--bg-surface)' }}>
            <td style={{ ...sticky, background: 'var(--bg-surface)', fontWeight: 800 }}>Jami · {report.currency}</td>
            {REPORT_COLUMNS.map(column => (
              <td key={column.key} style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 800 }}>
                <Figure value={report.totals[column.key]} currency={report.currency} count={column.count} />
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function Reports() {
  const toast = useToast();
  const can = usePermission();
  const { activeTenant } = useTenant();
  const [period, setPeriod] = useState(() => presetRange('month', shopDayKey()));
  const [currency, setCurrency] = useState('UZS');
  const [onlyActive, setOnlyActive] = useState(false);
  const [result, setResult] = useState({ key: null, tenantId: null, report: null, error: null });
  const [exporting, setExporting] = useState(false);
  const allowed = can('analytics.view_dashboard') && can('catalog.view_cost_price');
  const { dateFrom, dateTo } = period;
  const problem = periodProblem(dateFrom, dateTo);
  const params = { date_from: dateFrom, date_to: dateTo, currency };
  const tenantId = activeTenant?.id ?? null;
  const requestKey = JSON.stringify([tenantId, dateFrom, dateTo, currency]);

  useEffect(() => {
    if (!allowed || problem) return undefined;
    // A newer period cancels the older request, so it cannot overwrite it.
    const controller = new AbortController();
    analyticsApi.getDailySummary({ date_from: dateFrom, date_to: dateTo, currency }, { signal: controller.signal })
      .then(report => { if (!controller.signal.aborted) setResult({ key: requestKey, tenantId, report, error: null }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key: requestKey, tenantId, report: null, error }); });
    return () => controller.abort();
  }, [allowed, problem, requestKey, tenantId, dateFrom, dateTo, currency]);

  if (!allowed) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Bu hisobotda tannarx va foyda bor. Uni ko‘rish uchun “Ish stoli” va “Tannarx va foydani ko‘rish” ruxsatlari kerak. Do‘kon egasidan so‘rang.
      </div>
    );
  }

  const fresh = result.key === requestKey;
  const loading = !problem && !fresh;
  // While the next period loads, the last answer for this shop stays on screen, dimmed.
  const report = !problem && result.tenantId === tenantId ? result.report : null;
  const days = report ? (onlyActive ? activeDays(report.days) : report.days) : [];
  const preset = presetOf(dateFrom, dateTo, shopDayKey());
  const totals = report?.totals;

  const onExcel = async () => {
    setExporting(true);
    try {
      const blob = await analyticsApi.exportDailySummary(params);
      downloadFile(blob, reportFileName(dateFrom, dateTo, currency));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="daily-summary">
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>Kunma-kun umumiy hisobot</h2>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 13 }}>
              Har kuni: kirim, ta’minotchiga to‘lov, savdo va to‘lov turlari, qaytgan qarz, xarajat va sof foyda.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onExcel} disabled={Boolean(problem) || exporting}>
            <FileSpreadsheet size={16} /> {exporting ? 'Tayyorlanmoqda...' : 'Excel'}
          </button>
        </div>
        <div role="group" aria-label="Davr" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {PERIOD_PRESETS.map(option => (
            <button key={option.value} type="button" aria-pressed={preset === option.value}
              className={preset === option.value ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 12px' }}
              onClick={() => setPeriod(presetRange(option.value, shopDayKey()))}>
              {option.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13 }}>Dan</span>
            <input className="input-field" type="date" value={dateFrom} aria-label="Davr boshi"
              onChange={event => setPeriod(current => ({ ...current, dateFrom: event.target.value }))} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13 }}>Gacha</span>
            <input className="input-field" type="date" value={dateTo} aria-label="Davr oxiri"
              onChange={event => setPeriod(current => ({ ...current, dateTo: event.target.value }))} />
          </label>
          <div role="radiogroup" aria-label="Valyuta" style={{ display: 'flex', gap: 6 }}>
            {['UZS', 'USD'].map(code => (
              <button key={code} type="button" role="radio" aria-checked={currency === code}
                className={currency === code ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 12px' }}
                onClick={() => setCurrency(code)}>
                {code}
              </button>
            ))}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={onlyActive} onChange={event => setOnlyActive(event.target.checked)} />
            Faqat harakat bo‘lgan kunlar
          </label>
        </div>
        {problem && <div role="alert" style={{ color: 'var(--danger, #b91c1c)', fontSize: 13 }}>{problem}</div>}
      </div>

      {fresh && result.error && <div className="glass-card" role="alert" style={{ padding: 16 }}>{result.error.message}</div>}
      {loading && !report && <div className="glass-card" style={{ padding: 28, textAlign: 'center' }}><IlbiLoader size={40} inline /></div>}

      {report && (
        <div style={{ display: 'grid', gap: 16, opacity: loading ? 0.55 : 1, transition: 'opacity 120ms' }} aria-busy={loading}
          data-testid="daily-summary-report">
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
            <SummaryCard title="Savdo" value={totals.sales} currency={report.currency}
              note={`${formatNumber(totals.receipts, 0)} ta chek · qaytarildi ${formatMoney(totals.returned, report.currency)}`} />
            <SummaryCard title="Yalpi foyda" value={totals.gross_profit} currency={report.currency} note="Savdo − sotilgan tovar tannarxi" />
            <SummaryCard title="Xarajat va hisobdan chiqarish" value={Number(totals.expenses) + Number(totals.write_offs)} currency={report.currency}
              note={`Xarajat ${formatMoney(totals.expenses, report.currency)} · chiqarildi ${formatMoney(totals.write_offs, report.currency)}`} />
            <SummaryCard title="Sof foyda" value={totals.net_profit} currency={report.currency} tone="var(--success, #047857)"
              note={`${dayDate(report.date_from)} – ${dayDate(report.date_to)}`} />
          </div>

          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <DailyTable report={report} days={days} />
          </div>

          <details className="glass-card" style={{ padding: '12px 16px' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Info size={16} aria-hidden="true" /> Qanday hisoblanadi?
            </summary>
            <dl style={{ display: 'grid', gap: 8, margin: '12px 0 0' }}>
              {(report.notes || []).map(note => (
                <div key={note.label}>
                  <dt style={{ fontWeight: 700 }}>{note.label}</dt>
                  <dd style={{ margin: 0, color: 'var(--text-secondary)' }}>{note.text}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      )}
    </div>
  );
}
