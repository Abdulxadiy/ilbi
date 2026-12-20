import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgePlus, CalendarDays, Lock, LockOpen, ScrollText, SlidersHorizontal, UserCog, Wallet,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { payrollApi } from '../api/client';
import { useConfirm } from '../context/ConfirmContext';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { usePaginatedList } from '../hooks/usePaginatedList';
import usePersistedState from '../hooks/usePersistedState';
import CustomSelect from '../components/common/CustomSelect';
import DateRangeFilter from '../components/common/DateRangeFilter';
import ExcelExportButton from '../components/common/ExcelExportButton';
import IlbiLoader from '../components/common/IlbiLoader';
import Pagination from '../components/common/Pagination';
import { usePermission } from '../components/inventory/documents/usePermission';
import {
  DaysModal, EntriesTable, HistoryModal, MoneyModal, ReopenModal, TermModal,
} from '../components/payroll/PayrollModals';
import {
  KIND_FILTERS, balanceTone, balancesText, closeState, money, monthName, sheetCurrencies, totalsOf,
} from '../components/payroll/payrollModel';
import { rangeFileName, rangeOfChoice } from '../utils/dateRange.js';
import { formatDate, formatDateTime, shopDayKey } from '../utils/displayFormat.js';

const TABS = [
  { id: 'sheet', label: 'Oylik varaqasi', icon: ScrollText },
  { id: 'terms', label: 'Oylik shartlari', icon: UserCog },
  { id: 'journal', label: 'Yozuvlar jurnali', icon: Wallet },
];

const muted = { color: 'var(--text-muted)' };

function StatusBadge({ status }) {
  const closed = status === 'closed';
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 999, fontSize: 12.5, fontWeight: 700,
      background: closed ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.14)', color: closed ? '#047857' : '#b45309',
    }}>
      {closed ? <Lock size={13} /> : <LockOpen size={13} />}{closed ? 'Yopilgan' : 'Ochiq: hisob joriy holatda'}
    </span>
  );
}

function SummaryCards({ sheet }) {
  return sheetCurrencies(sheet).map(currency => {
    const totals = totalsOf(sheet, currency);
    const cards = [
      ['Hisoblandi', totals.accrued, 'Oylik, bonus va jarimadan keyin'],
      ['Berildi', totals.paid, 'Avans va oylik to‘lovlari'],
      ['To‘lanadi', totals.toPay, totals.opening ? `O‘tgan oydan ${money(totals.opening, currency)} bilan` : 'Oy oxiridagi qoldiq'],
    ];
    return (
      <div key={currency} className="glass-card" data-testid="payroll-summary"
        style={{ padding: 14, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        {cards.map(([title, value, note]) => (
          <div key={title} style={{ display: 'grid', gap: 2 }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{title} · {currency}</span>
            <strong style={{ fontSize: 19, color: title === 'To‘lanadi' ? balanceTone(value) : undefined }}>{money(value, currency)}</strong>
            <small style={muted}>{note}</small>
          </div>
        ))}
      </div>
    );
  });
}

function LineDetails({ line, currency }) {
  if (!line) return <span style={muted}>—</span>;
  const parts = [
    Number(line.monthly_part) ? `belgilangan ${money(line.monthly_part, currency)} (${line.covered_days}/${line.calendar_days} kun)` : '',
    Number(line.daily_part) ? `kunbay ${money(line.daily_part, currency)}` : '',
    Number(line.percent_part) ? `foiz ${money(line.percent_part, currency)} (${money(line.percent_base_amount, currency)} dan)` : '',
  ].filter(Boolean);
  return <small style={{ ...muted, display: 'block' }}>{parts.join(' · ') || 'bu oyda hisoblanmadi'}</small>;
}

function SheetTab({ tenantId, onChanged, revision }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [month, setMonth] = useState('');
  const [result, setResult] = useState({ key: '', sheet: null, error: '' });
  const [money_, setMoney] = useState(null);
  const [days, setDays] = useState(null);
  const [history, setHistory] = useState(null);
  const [reopen, setReopen] = useState('');
  const [closing, setClosing] = useState(false);
  const [localRevision, setLocalRevision] = useState(0);
  const reload = useCallback(() => setLocalRevision(value => value + 1), []);

  const requestKey = JSON.stringify([month, tenantId, localRevision, revision]);
  useEffect(() => {
    const controller = new AbortController();
    payrollApi.sheet(month ? { month } : {}, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult({ key: requestKey, sheet: data, error: '' }); })
      .catch(failure => { if (!controller.signal.aborted) setResult(old => ({ ...old, key: requestKey, error: failure.message })); });
    return () => controller.abort();
  }, [month, requestKey]);
  const { sheet, error } = result;
  const loading = result.key !== requestKey;
  const setSheet = update => setResult(old => ({ ...old, sheet: typeof update === 'function' ? update(old.sheet) : update }));

  if (error && !sheet) return <div className="glass-card" role="alert" style={{ padding: 20 }}>{error}</div>;
  if (!sheet) return <div className="glass-card" style={{ padding: 30, textAlign: 'center' }}><IlbiLoader size={44} inline /></div>;

  const open = sheet.status === 'open';
  const close = closeState(sheet);
  const changed = () => { reload(); onChanged(); };
  const closeMonth = async () => {
    const yes = await confirm({
      title: `${sheet.month_name}ni yopish`,
      message: 'Har bir xodimning shu oydagi oyligi hisobga yoziladi va oy qulflanadi: bonus, jarima va ishlagan kunlar endi o‘zgarmaydi. Berilmagan pul keyingi oyga “O‘tgan oydan” bo‘lib o‘tadi.',
      confirmText: 'Oyni yopish', cancelText: 'Bekor qilish', type: 'warning',
    });
    if (!yes) return;
    setClosing(true);
    try {
      const data = await payrollApi.closeMonth(sheet.month);
      setSheet(current => ({ ...current, ...data }));
      toast.success(`${sheet.month_name} yopildi.`);
      changed();
    } catch (failure) { toast.error(failure.message); } finally { setClosing(false); }
  };
  const latestClosed = sheet.months.find(item => item.status === 'closed')?.month;
  const behind = sheet.next_to_close && sheet.next_to_close < sheet.month;

  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="payroll-sheet">
      <div className="glass-card" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <div style={{ minWidth: 190 }}>
            <CustomSelect value={sheet.month} onChange={value => setMonth(String(value))} fullWidth aria-label="Oy"
              options={sheet.months.map(item => ({ value: item.month, label: `${item.month_name}${item.status === 'closed' ? ' · yopilgan' : ''}` }))} />
          </div>
          <StatusBadge status={sheet.status} />
          {sheet.closed_by && <small style={muted}>{sheet.closed_by} · {formatDateTime(sheet.closed_at)}</small>}
          {loading && <IlbiLoader size={22} inline />}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <ExcelExportButton endpoint="/payroll/sheet/export/" params={{ month: sheet.month }}
            filename={`ilbi-oylik-varaqasi-${sheet.month}.xlsx`} label="Excel" title="Oylik varaqasini Excelga yuklash" />
          {sheet.can_manage && open && (
            <button type="button" className="btn btn-primary" disabled={!close.can || closing} onClick={closeMonth} title={close.why || 'Oyni yopish'}>
              <Lock size={16} /> Oyni yopish
            </button>
          )}
          {sheet.owner_side && !open && sheet.month === latestClosed && (
            <button type="button" className="btn btn-secondary" onClick={() => setReopen(sheet.month)}><LockOpen size={16} /> Qayta ochish</button>
          )}
        </div>
      </div>
      {behind ? (
        <div className="glass-card" role="status" style={{ padding: 12, fontSize: 13.5 }}>
          {monthName(sheet.next_to_close)} hali yopilmagan, shuning uchun “O‘tgan oydan” ustunida o‘sha oyning oyligi yo‘q.
          {sheet.can_manage ? ' Oylar tartib bilan yopiladi: avval o‘sha oyni yoping.' : ''}
        </div>
      ) : sheet.can_manage && open && close.why && <div className="glass-card" role="status" style={{ padding: 12, fontSize: 13.5 }}>{close.why}</div>}
      <SummaryCards sheet={sheet} />
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Xodim</th><th>Oylik sharti</th><th style={{ textAlign: 'center' }}>Kun</th>
                <th style={{ textAlign: 'right' }}>Hisoblandi</th><th style={{ textAlign: 'right' }}>Bonus / jarima</th>
                <th style={{ textAlign: 'right' }}>O‘tgan oydan</th><th style={{ textAlign: 'right' }}>Berildi</th>
                <th style={{ textAlign: 'right' }}>To‘lanadi</th><th aria-label="Amallar" />
              </tr>
            </thead>
            <tbody>
              {!sheet.rows.length && (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 26, ...muted }}>
                  Bu oyda oylik yo‘q. Avval “Oylik shartlari” bo‘limida xodimlarga shart qo‘ying.
                </td></tr>
              )}
              {sheet.rows.map(row => {
                const line = row.line;
                const plus = Number(row.bonuses) + Number(row.corrections);
                return (
                  <tr key={`${row.employee_id}-${row.currency}`} data-testid="payroll-row" style={row.is_active ? undefined : { opacity: 0.75 }}>
                    <td>
                      <strong>{row.name}</strong>
                      <small style={{ ...muted, display: 'block' }}>{row.position || 'Xodim'}{row.left_on ? ` · ${formatDate(row.left_on)} da ketgan` : ''}</small>
                    </td>
                    <td style={{ maxWidth: 260 }}>
                      {line?.terms?.length ? line.terms.map(part => <div key={`${part.id}-${part.from}`} style={{ fontSize: 13 }}>{part.text}</div>) : <span style={muted}>—</span>}
                      <LineDetails line={line} currency={row.currency} />
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {line ? (
                        <span title={line.worked_days_typed ? `Qo‘lda yozilgan; tizim sanagani ${line.worked_days_counted}` : 'Savdo va smena kunlari'}>
                          {line.worked_days}{line.worked_days_typed ? '*' : ''}
                        </span>
                      ) : '—'}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{money(row.accrued, row.currency)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {plus ? <div style={{ color: '#047857' }}>+{money(plus, row.currency)}</div> : null}
                      {Number(row.fines) ? <div style={{ color: '#b91c1c' }}>−{money(row.fines, row.currency)}</div> : null}
                      {!plus && !Number(row.fines) && <span style={muted}>—</span>}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{Number(row.opening) ? money(row.opening, row.currency) : <span style={muted}>—</span>}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{Number(row.paid) ? money(row.paid, row.currency) : <span style={muted}>—</span>}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: balanceTone(row.to_pay) }}>{money(row.to_pay, row.currency)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {sheet.can_pay && (
                        <button type="button" className="table-action-btn" title="Avans yoki oylik berish" aria-label={`${row.name}: pul berish`}
                          onClick={() => setMoney({ row, mode: 'pay', month: sheet.month, months: sheet.months, canPayCash: sheet.can_pay_cash })}><Wallet size={16} /></button>
                      )}
                      {sheet.can_manage && open && (
                        <button type="button" className="table-action-btn" title="Bonus yoki jarima" aria-label={`${row.name}: bonus yoki jarima`}
                          onClick={() => setMoney({ row, mode: 'adjust', month: sheet.month, months: sheet.months })}><BadgePlus size={16} /></button>
                      )}
                      {sheet.can_manage && open && line && (
                        <button type="button" className="table-action-btn" title="Ishlagan kunlar" aria-label={`${row.name}: ishlagan kunlar`}
                          onClick={() => setDays({ row, month: sheet.month })}><CalendarDays size={16} /></button>
                      )}
                      {sheet.owner_side && open && (
                        <button type="button" className="table-action-btn" title="Boshlang‘ich qoldiq yoki tuzatish" aria-label={`${row.name}: tuzatish`}
                          onClick={() => setMoney({ row, mode: 'correct', month: sheet.month, months: sheet.months })}><SlidersHorizontal size={16} /></button>
                      )}
                      <button type="button" className="table-action-btn" title="Hisob-kitob tarixi" aria-label={`${row.name}: tarix`}
                        onClick={() => setHistory(row)}><ScrollText size={16} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <small style={muted}>* qo‘lda yozilgan ishlagan kunlar. Kunlar avtomatik: xodim savdo qilgan, smena ochgan yoki yopgan kunlar.</small>
      <MoneyModal target={money_} onClose={() => setMoney(null)} onDone={() => { setMoney(null); changed(); }} />
      <DaysModal target={days} onClose={() => setDays(null)} onDone={data => { setDays(null); setSheet(current => ({ ...current, ...data })); onChanged(); }} />
      <ReopenModal month={reopen} onClose={() => setReopen('')} onDone={data => { setReopen(''); setSheet(current => ({ ...current, ...data })); changed(); }} />
      <HistoryModal person={history} onClose={() => setHistory(null)} />
    </div>
  );
}

function TermsTab({ tenantId, focusId, revision, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(null);
  const [focusDone, setFocusDone] = useState(false);
  const [history, setHistory] = useState(null);
  const [localRevision, setLocalRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    payrollApi.employees({ signal: controller.signal })
      .then(body => { if (!controller.signal.aborted) { setData(body); setError(''); } })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [tenantId, localRevision, revision]);

  // Opened from a card on the Xodimlar page: that person's term form comes up once.
  const focused = !focusDone && focusId && data?.owner_side
    ? data.results.find(row => String(row.employee_id) === String(focusId)) || null : null;
  const editing = picked || focused;
  const setEditing = person => { setPicked(person); if (!person) setFocusDone(true); };

  if (error) return <div className="glass-card" role="alert" style={{ padding: 20 }}>{error}</div>;
  if (!data) return <div className="glass-card" style={{ padding: 30, textAlign: 'center' }}><IlbiLoader size={44} inline /></div>;
  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="payroll-terms">
      <div className="glass-card" style={{ padding: 14, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        Har xodimga oylik sharti: belgilangan oylik, kunbay, savdodan foiz yoki ularning aralashmasi. Shart tanlangan sanadan
        boshlab ishlaydi; eski oylar eski shart bilan qoladi. Balans: yopilgan oylarning oyligi minus berilgan avans va oyliklar;
        ochiq oyning oyligi oy yopilganda qo‘shiladi. {data.owner_side ? '' : 'Shartni faqat do‘kon egasi yoki o‘rinbosar o‘zgartiradi.'}
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr><th>Xodim</th><th>Hozirgi shart</th><th>Keyingi shart</th><th style={{ textAlign: 'right' }}>Balans</th><th aria-label="Amallar" /></tr>
            </thead>
            <tbody>
              {!data.results.length && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 26, ...muted }}>Do‘konda xodim yo‘q. Avval “Xodimlar” sahifasida xodim qo‘shing.</td></tr>}
              {data.results.map(person => (
                <tr key={person.employee_id} data-testid="payroll-person" style={person.is_active ? undefined : { opacity: 0.7 }}>
                  <td>
                    <strong>{person.name}</strong>
                    <small style={{ ...muted, display: 'block' }}>{person.position || 'Xodim'}{person.left_on ? ` · ${formatDate(person.left_on)} da ketgan` : ''}</small>
                  </td>
                  <td>{person.term ? <><div>{person.term.text}</div><small style={muted}>{formatDate(person.term.starts_on)} dan</small></> : <span style={muted}>Shart qo‘yilmagan</span>}</td>
                  <td>{person.next_term ? <><div>{person.next_term.text}</div><small style={muted}>{formatDate(person.next_term.starts_on)} dan</small></> : <span style={muted}>—</span>}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{balancesText(person.balances)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {data.owner_side && (
                      <button type="button" className="btn btn-secondary" style={{ padding: '6px 10px' }} onClick={() => setEditing(person)}
                        aria-label={`${person.name}: oylik sharti`}><UserCog size={15} /> {person.term ? 'O‘zgartirish' : 'Shart qo‘yish'}</button>
                    )}
                    <button type="button" className="table-action-btn" title="Hisob-kitob tarixi" aria-label={`${person.name}: tarix`} onClick={() => setHistory(person)}><ScrollText size={16} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <TermModal person={editing} lockedUntil={data.locked_until} onClose={() => setEditing(null)}
        onSaved={saved => { if (saved) setEditing(null); setLocalRevision(value => value + 1); onChanged(); }} />
      <HistoryModal person={history} onClose={() => setHistory(null)} />
    </div>
  );
}

const ALL_DAYS = { datePreset: 'all', startDate: '', endDate: '' };

function JournalTab({ tenantId, revision }) {
  const [choice, setChoice] = usePersistedState(`ilbi_payroll_journal_v1:${tenantId || 'pending'}`, ALL_DAYS);
  const [kind, setKind] = useState('all');
  const [employee, setEmployee] = useState('');
  const [people, setPeople] = useState([]);
  const days = rangeOfChoice(choice.datePreset, choice.startDate, choice.endDate, shopDayKey());
  const choose = (picked, { preset = 'custom' } = {}) => setChoice({
    datePreset: preset, startDate: preset === 'custom' ? picked.dateFrom : '', endDate: preset === 'custom' ? picked.dateTo : '',
  });
  const filters = useMemo(() => ({
    date_from: days.dateFrom || undefined, date_to: days.dateTo || undefined, kind: kind !== 'all' ? kind : undefined,
    employee: employee || undefined, revision,
  }), [days.dateFrom, days.dateTo, kind, employee, revision]);
  const fetchPage = useCallback(({ revision: _revision, ...params }, options) => payrollApi.entries(params, options), []);
  const list = usePaginatedList(fetchPage, filters, { tenantId });

  useEffect(() => {
    const controller = new AbortController();
    payrollApi.employees({ signal: controller.signal })
      .then(body => { if (!controller.signal.aborted) setPeople(body.results || []); })
      .catch(() => {});
    return () => controller.abort();
  }, [tenantId]);

  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="payroll-journal">
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12 }}>
        <DateRangeFilter value={days} preset={choice.datePreset} onChange={choose} allowAll label="Davr" />
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', alignItems: 'center' }}>
          <CustomSelect value={employee} onChange={value => setEmployee(String(value))} fullWidth aria-label="Xodim"
            options={[{ value: '', label: 'Barcha xodimlar' }, ...people.map(person => ({ value: String(person.employee_id), label: person.name }))]} />
          <CustomSelect value={kind} onChange={value => setKind(String(value))} fullWidth aria-label="Yozuv turi" options={KIND_FILTERS} />
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <ExcelExportButton endpoint="/payroll/entries/export/"
              params={{ date_from: filters.date_from, date_to: filters.date_to, kind: filters.kind, employee: filters.employee }}
              filename={rangeFileName('ilbi-oylik-tolovlari', days.dateFrom, days.dateTo)} label="Excel"
              title="Joriy filtrlarga mos yozuvlarni Excelga yuklash" />
          </div>
        </div>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        {list.error && <div role="alert" style={{ padding: 16 }}>{list.error.message}</div>}
        {list.loading && !list.items.length ? <div style={{ padding: 24, textAlign: 'center' }}><IlbiLoader size={40} inline /></div> : <EntriesTable entries={list.items} showPerson />}
        {list.total > 20 && <div style={{ padding: 12 }}><Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} /></div>}
      </div>
    </div>
  );
}

export default function Payroll() {
  const can = usePermission();
  const { activeTenant } = useTenant();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(item => item.id === params.get('tab')) ? params.get('tab') : 'sheet';
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => setRevision(value => value + 1), []);

  if (!can('payroll.view_payroll') && !can('payroll.pay_salary')) {
    return <div className="glass-card" role="alert" style={{ padding: 24 }}>Xodimlar oyligini ko‘rish uchun ruxsat kerak. Do‘kon egasidan so‘rang.</div>;
  }
  const pick = id => setParams(id === 'sheet' ? {} : { tab: id }, { replace: true });
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="payroll-page">
      <div role="tablist" aria-label="Xodimlar oyligi bo‘limlari" className="glass-card" style={{ padding: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => pick(id)}
            className={tab === id ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '8px 14px' }}>
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>
      {tab === 'sheet' && <SheetTab tenantId={activeTenant?.id} revision={revision} onChanged={changed} />}
      {tab === 'terms' && <TermsTab tenantId={activeTenant?.id} focusId={params.get('employee')} revision={revision} onChanged={changed} />}
      {tab === 'journal' && <JournalTab tenantId={activeTenant?.id} revision={revision} />}
    </div>
  );
}
