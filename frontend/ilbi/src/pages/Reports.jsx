import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, RefreshCw } from 'lucide-react';
import { analyticsApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import IlbiLoader from '../components/common/IlbiLoader';
import DateRangeFilter from '../components/common/DateRangeFilter';
import PeriodReport from '../components/reports/PeriodReport';
import { Figure, ReportNotes, SummaryCard } from '../components/reports/ReportParts';
import { usePermission } from '../components/inventory/documents/usePermission';
import { downloadFile } from '../utils/downloadFile';
import { formatMoney, formatNumber, shopDayKey, weekdayName } from '../utils/displayFormat';
import { dayDate, periodReportFileName } from '../utils/periodReport';
import {
  COLUMN_GROUPS,
  MAX_REPORT_DAYS,
  REPORT_COLUMNS,
  activeDays,
  periodProblem,
  presetRange,
  reportFileName,
} from '../utils/dailySummary';

// The two reports on this page share the period and the currency.
const VIEWS = {
  daily: {
    label: 'Kunma-kun',
    title: 'Kunma-kun umumiy hisobot',
    text: 'Har kuni: kirim, ta’minotchiga to‘lov, savdo va to‘lov turlari, qaytgan qarz, xarajat va sof foyda.',
    excel: 'Excel',
    load: analyticsApi.getDailySummary,
    download: analyticsApi.exportDailySummary,
    fileName: reportFileName,
  },
  period: {
    label: 'Davr hisoboti',
    title: 'Davr (oylik) hisoboti',
    text: 'Tanlangan oy yoki davr bir joyda: savdo, foyda, tovarlar, kategoriyalar, sotuvchilar, to‘lov turlari va xarajatlar. Excel faylida har biri alohida varaqda.',
    excel: 'Excel (to‘liq hisobot)',
    load: analyticsApi.getPeriodReport,
    download: analyticsApi.exportPeriodReport,
    fileName: periodReportFileName,
  },
};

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
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('hisobot') === 'davr' ? 'period' : 'daily';
  const kind = VIEWS[view];
  // The days and the pill that chose them: on the 1st and the 7th another pill covers the same days.
  const [period, setPeriodState] = useState(() => ({ ...presetRange('month', shopDayKey()), preset: 'month' }));
  const setPeriod = (picked, { preset = 'custom' } = {}) => setPeriodState({ dateFrom: picked.dateFrom, dateTo: picked.dateTo, preset });
  const [currency, setCurrency] = useState('UZS');
  const [onlyActive, setOnlyActive] = useState(false);
  const [result, setResult] = useState({ key: null, view: null, tenantId: null, report: null, error: null });
  const [exporting, setExporting] = useState(false);
  const allowed = can('analytics.view_dashboard') && can('catalog.view_cost_price');
  const { dateFrom, dateTo } = period;
  const problem = periodProblem(dateFrom, dateTo);
  const params = { date_from: dateFrom, date_to: dateTo, currency };
  const tenantId = activeTenant?.id ?? null;
  // "Qayta urinish" after a failed answer asks again for the same days.
  const [attempt, setAttempt] = useState(0);
  const requestKey = JSON.stringify([view, tenantId, dateFrom, dateTo, currency, attempt]);

  useEffect(() => {
    if (!allowed || problem) return undefined;
    // A newer period cancels the older request, so it cannot overwrite it.
    const controller = new AbortController();
    VIEWS[view].load({ date_from: dateFrom, date_to: dateTo, currency }, { signal: controller.signal })
      .then(report => { if (!controller.signal.aborted) setResult({ key: requestKey, view, tenantId, report, error: null }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key: requestKey, view, tenantId, report: null, error }); });
    return () => controller.abort();
  }, [allowed, problem, requestKey, view, tenantId, dateFrom, dateTo, currency]);

  const showView = next => setSearchParams(previous => {
    const params = new URLSearchParams(previous);
    if (next === 'period') params.set('hisobot', 'davr');
    else params.delete('hisobot');
    return params;
  }, { replace: true });

  if (!allowed) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Bu hisobotda tannarx va foyda bor. Uni ko‘rish uchun “Ish stoli” va “Tannarx va foydani ko‘rish” ruxsatlari kerak. Do‘kon egasidan so‘rang.
      </div>
    );
  }

  const fresh = result.key === requestKey;
  const loading = !problem && !fresh;
  // While the next period loads, the last answer for this shop and report stays on screen, dimmed.
  const report = !problem && result.tenantId === tenantId && result.view === view ? result.report : null;
  const days = report && view === 'daily' ? (onlyActive ? activeDays(report.days) : report.days) : [];
  const totals = report?.totals;

  const onExcel = async () => {
    setExporting(true);
    try {
      const blob = await kind.download(params);
      downloadFile(blob, kind.fileName(dateFrom, dateTo, currency));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="daily-summary">
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <div role="tablist" aria-label="Hisobot turi" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {Object.entries(VIEWS).map(([value, option]) => (
            <button key={value} type="button" role="tab" aria-selected={view === value}
              className={view === value ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 14px' }}
              onClick={() => showView(value)}>
              {option.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>{kind.title}</h2>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 13 }}>{kind.text}</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onExcel} disabled={Boolean(problem) || exporting}>
            <FileSpreadsheet size={16} /> {exporting ? 'Tayyorlanmoqda...' : kind.excel}
          </button>
        </div>
        <DateRangeFilter value={period} preset={period.preset} onChange={setPeriod} maxDays={MAX_REPORT_DAYS} label="Davr" />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <div role="radiogroup" aria-label="Valyuta" style={{ display: 'flex', gap: 6 }}>
            {['UZS', 'USD'].map(code => (
              <button key={code} type="button" role="radio" aria-checked={currency === code}
                className={currency === code ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 12px' }}
                onClick={() => setCurrency(code)}>
                {code}
              </button>
            ))}
          </div>
          {view === 'daily' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={onlyActive} onChange={event => setOnlyActive(event.target.checked)} />
              Faqat harakat bo‘lgan kunlar
            </label>
          )}
        </div>
        {problem && <div role="alert" style={{ color: 'var(--danger, #b91c1c)', fontSize: 13 }}>{problem}</div>}
      </div>

      {fresh && result.error && (
        <div className="glass-card" role="alert" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{result.error.message}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setAttempt(value => value + 1)}>
            <RefreshCw size={16} /> Qayta urinish
          </button>
        </div>
      )}
      {loading && !report && <div className="glass-card" style={{ padding: 28, textAlign: 'center' }}><IlbiLoader size={40} inline /></div>}

      {report && view === 'period' && <PeriodReport report={report} loading={loading} />}

      {report && view === 'daily' && (
        <div style={{ display: 'grid', gap: 16, opacity: loading ? 0.55 : 1, transition: 'opacity 120ms' }} aria-busy={loading}
          data-testid="daily-summary-report">
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
            <SummaryCard title="Savdo" value={totals.sales} currency={report.currency}
              note={`${formatNumber(totals.receipts, 0)} ta chek · qaytarildi ${formatMoney(totals.returned, report.currency)}`} />
            <SummaryCard title="Yalpi foyda" value={totals.gross_profit} currency={report.currency} note="Savdo − sotilgan tovar tannarxi" />
            <SummaryCard title="Xarajat, ish haqi va hisobdan chiqarish" value={Number(totals.expenses) + Number(totals.salaries || 0) + Number(totals.write_offs)} currency={report.currency}
              note={`Xarajat ${formatMoney(totals.expenses, report.currency)} · ish haqi ${formatMoney(totals.salaries || 0, report.currency)} · chiqarildi ${formatMoney(totals.write_offs, report.currency)}`} />
            <SummaryCard title="Sof foyda" value={totals.net_profit} currency={report.currency} tone="var(--success, #047857)"
              note={`${dayDate(report.date_from)} – ${dayDate(report.date_to)}`} />
          </div>

          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <DailyTable report={report} days={days} />
          </div>

          <ReportNotes notes={report.notes} />
        </div>
      )}
    </div>
  );
}
