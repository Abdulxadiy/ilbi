import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { payrollApi } from '../../api/client';
import { useConfirm } from '../../context/ConfirmContext';
import { useTenant } from '../../context/TenantContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { localStore } from '../../utils/brandStorage';
import { formatDate, formatDateTime, shopDayKey } from '../../utils/displayFormat';
import { getOrCreateRequestKey } from '../../utils/requestKey';
import IlbiLoader from '../common/IlbiLoader';
import Modal from '../common/Modal';
import {
  CURRENCIES, KINDS, METHODS, PERCENT_BASES, amountInput, balanceTone, balanceWords, balancesText, defaultStart, money,
  monthName, moneyProblems, nextMonthStart, percentInput, termProblems, termText,
} from './payrollModel';

const label = { display: 'grid', gap: 4 };
const caption = { fontSize: 13, fontWeight: 600 };
const hint = { color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.45 };
const fieldError = (errors, name) => errors[name] && <small className="field-error" role="alert">{String(errors[name])}</small>;

function Choice({ value, options, onChange, name }) {
  return (
    <div role="radiogroup" aria-label={name} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([key, text]) => (
        <button key={key} type="button" role="radio" aria-checked={value === key} style={{ padding: '6px 12px' }}
          className={value === key ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function errorsOf(error) {
  return error?.data && typeof error.data === 'object' ? error.data : {};
}

/* --- Oylik sharti ------------------------------------------------------- */

function TermForm({ person, lockedUntil, onClose, onSaved }) {
  const toast = useToast();
  const confirm = useConfirm();
  const today = shopDayKey();
  const current = person.term;
  const [form, setForm] = useState(() => ({
    starts_on: defaultStart(today, lockedUntil),
    currency: current?.currency || 'UZS',
    monthly_amount: current && Number(current.monthly_amount) ? String(Number(current.monthly_amount)) : '',
    daily_rate: current && Number(current.daily_rate) ? String(Number(current.daily_rate)) : '',
    percent: current && Number(current.percent) ? String(Number(current.percent)) : '',
    percent_base: current?.percent_base || 'sales',
    note: '',
  }));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(null);
  const set = (key, value) => setForm(old => ({ ...old, [key]: value }));

  useEffect(() => {
    const controller = new AbortController();
    payrollApi.employee(person.employee_id, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setHistory(data.terms || []); })
      .catch(() => { if (!controller.signal.aborted) setHistory([]); });
    return () => controller.abort();
  }, [person.employee_id]);

  const submit = async event => {
    event.preventDefault();
    const problems = termProblems(form, lockedUntil);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    try {
      const saved = await payrollApi.setTerm(person.employee_id, {
        ...form, monthly_amount: form.monthly_amount || '0', daily_rate: form.daily_rate || '0', percent: form.percent || '0',
      });
      toast.success(`Oylik sharti saqlandi: ${saved.text}, ${formatDate(saved.starts_on)} dan.`);
      onSaved(saved);
    } catch (error) {
      setErrors(errorsOf(error));
      toast.error(error.message);
    } finally { setBusy(false); }
  };

  const remove = async term => {
    const yes = await confirm({
      title: 'Shartni o‘chirish',
      message: `${formatDate(term.starts_on)} dan boshlangan shart (${term.text}) o‘chirilsinmi? Undan oldingi shart davom etadi.`,
      confirmText: 'O‘chirish', cancelText: 'Bekor qilish', type: 'danger',
    });
    if (!yes) return;
    try {
      await payrollApi.deleteTerm(term.id);
      toast.success('Shart o‘chirildi.');
      setHistory(rows => rows.filter(row => row.id !== term.id));
      onSaved(null);
    } catch (error) { toast.error(error.message); }
  };

  const preview = termText(form);
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 14 }} data-testid="payroll-term-form">
      <p style={{ ...hint, margin: 0 }}>
        Uch qismni istalgan tarzda birga ishlatish mumkin. Belgilangan oylik shart ishlagan kalendar kunlariga bo‘linadi,
        kunbay ishlagan kunlarga ko‘paytiriladi, foiz xodimning o‘zi sotgan savdodan (qaytarishlar ayrilgan) olinadi.
        Hammasi bo‘sh bo‘lsa, shu sanadan oylik to‘xtaydi.
      </p>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <label style={label}>
          <span style={caption}>Qaysi sanadan *</span>
          <input type="date" className="input-field" value={form.starts_on} onChange={event => set('starts_on', event.target.value)}
            min={lockedUntil ? nextMonthStart(lockedUntil) : undefined} aria-label="Qaysi sanadan" />
          {fieldError(errors, 'starts_on')}
        </label>
        <label style={label}>
          <span style={caption}>Valyuta</span>
          <select className="input-field" value={form.currency} onChange={event => set('currency', event.target.value)} aria-label="Valyuta">
            {CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
          {fieldError(errors, 'currency')}
        </label>
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <label style={label}>
          <span style={caption}>Belgilangan oylik (oyiga)</span>
          <input className="input-field" inputMode="decimal" placeholder="0" value={form.monthly_amount} aria-label="Belgilangan oylik"
            onChange={event => { const next = amountInput(event.target.value); if (next !== null) set('monthly_amount', next); }} />
          {fieldError(errors, 'monthly_amount')}
        </label>
        <label style={label}>
          <span style={caption}>Kunbay (bir kunga)</span>
          <input className="input-field" inputMode="decimal" placeholder="0" value={form.daily_rate} aria-label="Kunbay"
            onChange={event => { const next = amountInput(event.target.value); if (next !== null) set('daily_rate', next); }} />
          {fieldError(errors, 'daily_rate')}
        </label>
        <label style={label}>
          <span style={caption}>Foiz, %</span>
          <input className="input-field" inputMode="decimal" placeholder="0" value={form.percent} aria-label="Foiz"
            onChange={event => { const next = percentInput(event.target.value); if (next !== null) set('percent', next); }} />
          {fieldError(errors, 'percent')}
        </label>
      </div>
      {Number(form.percent) > 0 && (
        <label style={label}>
          <span style={caption}>Foiz nimadan olinadi</span>
          <Choice name="Foiz nimadan olinadi" value={form.percent_base} onChange={value => set('percent_base', value)}
            options={PERCENT_BASES.map(item => [item.value, item.label])} />
        </label>
      )}
      <label style={label}>
        <span style={caption}>Izoh</span>
        <input className="input-field" maxLength={500} value={form.note} onChange={event => set('note', event.target.value)} aria-label="Izoh" />
      </label>
      <div className="glass-card" style={{ padding: 12, display: 'grid', gap: 2 }} data-testid="payroll-term-preview">
        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{form.starts_on ? `${formatDate(form.starts_on)} dan` : 'Yangi shart'}</span>
        <strong>{preview}</strong>
      </div>
      {fieldError(errors, 'detail')}
      <div style={{ display: 'grid', gap: 6 }}>
        <span style={caption}>Shartlar tarixi</span>
        {history === null && <IlbiLoader size={28} inline />}
        {history?.length === 0 && <small style={hint}>Hali shart qo‘yilmagan.</small>}
        {history?.map(term => (
          <div key={term.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
            <span><b>{formatDate(term.starts_on)}</b> dan · {term.text}{term.note ? ` · ${term.note}` : ''}</span>
            {term.locked
              ? <small style={hint}>yopilgan oyda ishlatilgan</small>
              : <button type="button" className="table-action-btn" onClick={() => remove(term)} title="O‘chirish" aria-label={`${formatDate(term.starts_on)} dagi shartni o‘chirish`}><Trash2 size={15} /></button>}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>Shartni saqlash</button>
      </div>
    </form>
  );
}

export function TermModal({ person, lockedUntil, onClose, onSaved }) {
  return (
    <Modal isOpen={Boolean(person)} onClose={onClose} title={person ? `Oylik sharti: ${person.name}` : ''} maxWidth={640}>
      {person && <TermForm key={person.employee_id} person={person} lockedUntil={lockedUntil} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

/* --- Pul: avans, oylik, bonus, jarima, tuzatish ------------------------- */

const MODES = {
  pay: { title: 'Pul berish', kinds: [['advance', 'Avans'], ['payout', 'Oylik to‘lash']], api: 'pay' },
  adjust: { title: 'Bonus yoki jarima', kinds: [['bonus', 'Bonus (+)'], ['fine', 'Jarima / ushlab qolish (−)']], api: 'adjust' },
  correct: { title: 'Boshlang‘ich qoldiq yoki tuzatish', kinds: [['opening', 'Boshlang‘ich qoldiq'], ['correction', 'Tuzatish']], api: 'correct' },
};

function MoneyForm({ target, onClose, onDone }) {
  const { row, mode, month, months = [], canPayCash } = target;
  const config = MODES[mode];
  const toast = useToast();
  const { user } = useAuth();
  const { activeTenant } = useTenant();
  const owed = Number(row.to_pay || 0);
  const [kind, setKindState] = useState(config.kinds[0][0]);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(row.currency || 'UZS');
  const [method, setMethod] = useState(canPayCash ? 'cash' : 'card');
  const [payMonth, setPayMonth] = useState(month);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const storageKey = `ilbi_payroll_${mode}:${user?.id}:${activeTenant?.id}:${row.employee_id}`;
  const openMonths = months.filter(item => item.status === 'open').map(item => item.month);
  const monthChoices = mode === 'pay' && kind === 'payout' ? months.map(item => item.month) : openMonths;

  // Paying the month's pay starts from what is left to pay; an advance starts empty.
  const setKind = next => {
    setKindState(next);
    if (mode === 'pay') setAmount(next === 'payout' && owed > 0 ? String(owed) : '');
  };
  const chosenMonth = monthChoices.includes(payMonth) ? payMonth : monthChoices[0] || payMonth;

  const submit = async event => {
    event.preventDefault();
    const problems = moneyProblems({ kind, amount, note, signed: mode === 'correct' });
    if (mode === 'pay' && method === 'cash' && !canPayCash) problems.method = 'Kassadan berish uchun kassa chiqimi ruxsati kerak.';
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const body = { kind, amount, currency, month: chosenMonth, note, ...(mode === 'pay' ? { method } : {}) };
    setBusy(true);
    try {
      // A lost answer is sent again with the same key, so money is never written twice.
      const entry = await payrollApi[config.api](row.employee_id, { ...body, request_key: getOrCreateRequestKey(storageKey, body) });
      localStore.removeItem(storageKey);
      toast.success(`${KINDS[entry.kind]} yozildi: ${money(Math.abs(Number(entry.amount)), entry.currency)}. Balans: ${balancesText(entry.balances)}.`);
      onDone(entry);
    } catch (error) {
      if (error.status && error.status < 500) localStore.removeItem(storageKey);
      setErrors(errorsOf(error));
      toast.error(error.message);
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid={`payroll-${mode}-form`}>
      <div className="glass-card" style={{ padding: 12, display: 'grid', gap: 2 }}>
        <strong>{row.name}</strong>
        <span style={{ color: balanceTone(row.to_pay) }}>
          {monthName(month)}: to‘lanadi {money(row.to_pay, row.currency)} · {balanceWords(row.to_pay)}
        </span>
      </div>
      <Choice name="Yozuv turi" value={kind} onChange={setKind} options={config.kinds} />
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(160px, 2fr) minmax(110px, 1fr)' }}>
        <label style={label}>
          <span style={caption}>Summa *{mode === 'correct' ? ' (minus: xodim qarzdor)' : ''}</span>
          <input className="input-field" inputMode="decimal" value={amount} autoFocus aria-label="Summa"
            onChange={event => { const next = amountInput(event.target.value, { signed: mode === 'correct' }); if (next !== null) setAmount(next); }} />
          {fieldError(errors, 'amount')}
        </label>
        <label style={label}>
          <span style={caption}>Valyuta</span>
          <select className="input-field" value={currency} onChange={event => setCurrency(event.target.value)} aria-label="Valyuta">
            {CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
          {fieldError(errors, 'currency')}
        </label>
      </div>
      {mode === 'pay' && (
        <label style={label}>
          <span style={caption}>Qanday berildi</span>
          <select className="input-field" value={method} onChange={event => setMethod(event.target.value)} aria-label="To‘lov usuli">
            {METHODS.map(item => (
              <option key={item.value} value={item.value} disabled={item.value === 'cash' && !canPayCash}>
                {item.label}{item.value === 'cash' && !canPayCash ? ' (kassa ruxsati yo‘q)' : ''}
              </option>
            ))}
          </select>
          {method === 'cash' && <small style={hint}>Pul ochiq kassa smenasidan “Ish haqi” chiqimi bo‘lib, xodimning ismi bilan yoziladi: smena hisobotida kimga qancha berilgani ko‘rinadi.</small>}
          {fieldError(errors, 'method')}
        </label>
      )}
      <label style={label}>
        <span style={caption}>Qaysi oy uchun</span>
        <select className="input-field" value={chosenMonth} onChange={event => setPayMonth(event.target.value)} aria-label="Qaysi oy uchun">
          {monthChoices.map(item => <option key={item} value={item}>{monthName(item)}</option>)}
        </select>
        {mode === 'pay' && kind === 'advance' && <small style={hint}>Avans faqat yopilmagan oyga beriladi; oy yopilganda oylikdan ayriladi.</small>}
        {fieldError(errors, 'month')}
      </label>
      <label style={label}>
        <span style={caption}>{kind === 'fine' || mode === 'correct' ? 'Sabab *' : 'Izoh'}</span>
        <textarea className="input-field" rows={2} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} aria-label="Izoh" />
        {fieldError(errors, 'note')}
      </label>
      {fieldError(errors, 'detail')}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>Yozish</button>
      </div>
    </form>
  );
}

export function MoneyModal({ target, onClose, onDone }) {
  return (
    <Modal isOpen={Boolean(target)} onClose={onClose} title={target ? MODES[target.mode].title : ''} maxWidth={560}>
      {target && <MoneyForm key={`${target.mode}:${target.row.employee_id}:${target.row.currency}`} target={target} onClose={onClose} onDone={onDone} />}
    </Modal>
  );
}

/* --- Ishlagan kunlar ----------------------------------------------------- */

function DaysForm({ target, onClose, onDone }) {
  const { row, month } = target;
  const toast = useToast();
  const line = row.line || {};
  const [days, setDays] = useState(String(line.worked_days ?? ''));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const send = async value => {
    setBusy(true);
    try {
      const sheet = await payrollApi.setDays(row.employee_id, { month, days: value, note });
      toast.success(value === null ? 'Kunlar yana avtomatik hisoblanadi.' : `Ishlagan kunlar: ${value}.`);
      onDone(sheet);
    } catch (error) {
      setErrors(errorsOf(error));
      toast.error(error.message);
    } finally { setBusy(false); }
  };
  const submit = event => {
    event.preventDefault();
    const value = Number(days);
    if (days === '' || !Number.isInteger(value) || value < 0 || value > (line.calendar_days || 31)) {
      setErrors({ days: `0 dan ${line.calendar_days || 31} gacha butun son kiriting.` });
      return;
    }
    send(value);
  };
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid="payroll-days-form">
      <p style={{ ...hint, margin: 0 }}>
        Tizim {row.name} savdo qilgan, smena ochgan yoki yopgan kunlarni sanadi: <b>{line.worked_days_counted ?? 0} kun</b>.
        Tabel bo‘yicha boshqa son bo‘lsa, shu yerga yozing.
      </p>
      <label style={label}>
        <span style={caption}>{monthName(month)}: ishlagan kunlar</span>
        <input className="input-field" inputMode="numeric" value={days} autoFocus aria-label="Ishlagan kunlar"
          onChange={event => /^\d{0,2}$/.test(event.target.value) && setDays(event.target.value)} />
        {fieldError(errors, 'days')}
      </label>
      <label style={label}>
        <span style={caption}>Izoh</span>
        <input className="input-field" maxLength={500} value={note} onChange={event => setNote(event.target.value)} aria-label="Izoh" />
      </label>
      {fieldError(errors, 'month')}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-secondary" disabled={busy || !line.worked_days_typed} onClick={() => send(null)}>Avtomatik hisobga qaytarish</button>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Saqlash</button>
        </div>
      </div>
    </form>
  );
}

export function DaysModal({ target, onClose, onDone }) {
  return (
    <Modal isOpen={Boolean(target)} onClose={onClose} title="Ishlagan kunlar" maxWidth={480}>
      {target && <DaysForm key={target.row.employee_id} target={target} onClose={onClose} onDone={onDone} />}
    </Modal>
  );
}

/* --- Oyni qayta ochish --------------------------------------------------- */

export function ReopenModal({ month, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault();
    if (reason.trim().length < 3) { toast.error('Sababini yozing.'); return; }
    setBusy(true);
    try {
      const sheet = await payrollApi.reopenMonth(month, reason.trim());
      toast.success(`${monthName(month)} qayta ochildi.`);
      setReason('');
      onDone(sheet);
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen={Boolean(month)} onClose={onClose} title={month ? `${monthName(month)}ni qayta ochish` : ''} maxWidth={520}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        <p style={{ ...hint, margin: 0 }}>
          Oyning hisoblangan oyligi bekor qilinadi (teskari yozuv bilan, tarix saqlanadi). Berilgan avans va oyliklar o‘zgarmaydi.
          Tuzatib bo‘lgach, oyni yana yoping.
        </p>
        <label style={label}>
          <span style={caption}>Sabab *</span>
          <textarea className="input-field" rows={2} value={reason} onChange={event => setReason(event.target.value)} aria-label="Sabab" />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
          <button type="submit" className="btn btn-danger" disabled={busy}>Qayta ochish</button>
        </div>
      </form>
    </Modal>
  );
}

/* --- Xodim hisob-kitobi (tarix) ------------------------------------------ */

export function EntriesTable({ entries, showPerson = false }) {
  if (!entries?.length) return <div style={{ ...hint, padding: 12 }}>Yozuv yo‘q.</div>;
  return (
    <div className="table-responsive">
      <table className="data-table" style={{ width: '100%' }}>
        <thead>
          <tr>
            <th>Vaqt</th>{showPerson && <th>Xodim</th>}<th>Oy</th><th>Turi</th><th style={{ textAlign: 'right' }}>Summa</th><th>Usul</th><th>Izoh</th><th>Kim yozdi</th>
          </tr>
        </thead>
        <tbody>
          {entries.map(entry => (
            <tr key={entry.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(entry.occurred_at)}</td>
              {showPerson && <td>{entry.employee_name}</td>}
              <td style={{ whiteSpace: 'nowrap' }}>{entry.month_name}</td>
              <td>{entry.kind_label}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600, color: Number(entry.amount) < 0 ? 'var(--text-secondary)' : 'var(--text-primary)' }}>
                {Number(entry.amount) > 0 ? '+' : '−'}{money(Math.abs(Number(entry.amount)), entry.currency)}
              </td>
              <td>{entry.method_label || '—'}{entry.from_till ? ' · kassa' : ''}</td>
              <td>{entry.note || '—'}</td>
              <td>{entry.created_by}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PersonHistory({ employeeId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    payrollApi.employee(employeeId, { signal: controller.signal })
      .then(body => { if (!controller.signal.aborted) setData(body); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [employeeId]);
  if (error) return <div role="alert">{error}</div>;
  if (!data) return <IlbiLoader size={40} inline />;
  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="payroll-history">
      <div className="glass-card" style={{ padding: 12, display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Yopilgan oylar va to‘lovlar bo‘yicha balans</span>
        <strong style={{ fontSize: 18 }}>{balancesText(data.balances)}</strong>
        <small style={hint}>Musbat: do‘kon xodimga qarz. Manfiy: xodim ortiqcha avans olgan. Ochiq oyning hisoblanayotgan oyligi bu songa hali qo‘shilmagan.</small>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <strong style={{ fontSize: 14 }}>Oylik shartlari</strong>
        {!data.terms.length && <small style={hint}>Shart yo‘q.</small>}
        {data.terms.map(term => <div key={term.id} style={{ fontSize: 13 }}><b>{formatDate(term.starts_on)}</b> dan · {term.text}{term.note ? ` · ${term.note}` : ''}</div>)}
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <strong style={{ fontSize: 14 }}>Yozuvlar</strong>
        <EntriesTable entries={data.entries} />
      </div>
    </div>
  );
}

export function HistoryModal({ person, onClose }) {
  return (
    <Modal isOpen={Boolean(person)} onClose={onClose} title={person ? `Hisob-kitob: ${person.name}` : ''} maxWidth={980}>
      {person && <PersonHistory key={person.employee_id} employeeId={person.employee_id} />}
    </Modal>
  );
}
