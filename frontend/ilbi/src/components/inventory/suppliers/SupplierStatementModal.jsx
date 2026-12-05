import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, PenLine, Printer, Wallet } from 'lucide-react';
import { suppliersApi } from '../../../api/client';
import { useTenant } from '../../../context/TenantContext';
import { useToast } from '../../../context/ToastContext';
import { downloadFile } from '../../../utils/downloadFile';
import { formatDate, formatDateTime, shopDayKey } from '../../../utils/displayFormat';
import { printInvoiceA4 } from '../../common/InvoiceA4Modal';
import IlbiLoader from '../../common/IlbiLoader';
import Modal from '../../common/Modal';
import { CURRENCIES, amountInput, balanceText, moneyOf, statementColumns } from './supplierMoney';

const PRINT_ID = 'printable-supplier-statement';
const tiyin = value => Math.round(Number(value || 0) * 100);

function SignedMoney({ value, currency }) {
  const amount = tiyin(value);
  if (!amount) return <>{moneyOf(0, currency)}</>;
  return (
    <span style={{ color: amount > 0 ? 'var(--danger, #b91c1c)' : 'var(--success, #047857)' }}>
      {moneyOf(Math.abs(amount), currency)} {amount > 0 ? 'qarzimiz' : 'avans'}
    </span>
  );
}

function TotalsLine({ label, totals, signed = false }) {
  const entries = Object.entries(totals || {});
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{label}</span>
      <strong>
        {entries.length
          ? entries.map(([currency, value], index) => (
            <span key={currency}>{index > 0 && ' · '}{signed ? <SignedMoney value={value} currency={currency} /> : moneyOf(tiyin(value), currency)}</span>
          ))
          : '—'}
      </strong>
    </div>
  );
}

function CorrectionForm({ supplier, onDone, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState({ kind: 'correction', direction: 'up', amount: '', currency: 'UZS', occurredOn: '', note: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const sent = useRef({ fingerprint: '', key: '' });
  const set = (name, value) => setForm(current => ({ ...current, [name]: value }));
  const submit = async event => {
    event.preventDefault();
    if (!(Number(form.amount) > 0)) { setErrors({ amount: 'Summani kiriting.' }); return; }
    const signed = (form.direction === 'up' ? 1 : -1) * Number(form.amount);
    const body = {
      kind: form.kind,
      amount: signed.toFixed(2),
      currency: form.currency,
      note: form.note.trim(),
      occurred_on: form.occurredOn || null,
    };
    // The same entry sent again after a lost answer keeps its key and is written once.
    const fingerprint = JSON.stringify(body);
    if (sent.current.fingerprint !== fingerprint) sent.current = { fingerprint, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const entry = await suppliersApi.correct(supplier.id, { ...body, idempotency_key: sent.current.key });
      toast.success(`Yozildi. ${balanceText(entry.balances)}.`);
      onDone(entry);
    } catch (error) {
      setErrors(error.data && typeof error.data === 'object' ? error.data : {});
      toast.error(error.message);
    } finally { setBusy(false); }
  };
  const fieldError = name => errors[name] && <small className="field-error" role="alert">{String(errors[name])}</small>;
  return (
    <form onSubmit={submit} className="glass-card" data-testid="supplier-correction-form"
      style={{ padding: 14, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Turi</span>
        <select className="input-field" value={form.kind} onChange={event => set('kind', event.target.value)}>
          <option value="opening">Boshlang‘ich qoldiq (ILBIdan oldingi qarz)</option>
          <option value="correction">Tuzatish (akt-sverka farqi)</option>
        </select>
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Natija</span>
        <select className="input-field" value={form.direction} onChange={event => set('direction', event.target.value)}>
          <option value="up">Qarzimiz oshadi</option>
          <option value="down">Qarzimiz kamayadi</option>
        </select>
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Summa *</span>
        <input className="input-field" inputMode="decimal" value={form.amount} aria-label="Tuzatish summasi"
          onChange={event => { const next = amountInput(event.target.value); if (next !== null) set('amount', next); }} />
        {fieldError('amount')}
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Valyuta</span>
        <select className="input-field" value={form.currency} onChange={event => set('currency', event.target.value)}>
          {CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Sana (ixtiyoriy)</span>
        <input className="input-field" type="date" max={shopDayKey()} value={form.occurredOn} onChange={event => set('occurredOn', event.target.value)} />
        {fieldError('occurred_on')}
      </label>
      <label style={{ display: 'grid', gap: 4, gridColumn: '1 / -1' }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Sabab *</span>
        <input className="input-field" value={form.note} maxLength={2000} required aria-label="Tuzatish sababi"
          placeholder="Masalan: 01.12.2026 dagi akt-sverka bo‘yicha" onChange={event => set('note', event.target.value)} />
        {fieldError('note')}
      </label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, gridColumn: '1 / -1' }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
        <button type="submit" className="btn btn-primary" disabled={busy || form.note.trim().length < 3}>Yozish</button>
      </div>
    </form>
  );
}

function StatementPrintSheet({ statement, shopName, period }) {
  const supplier = statement.supplier;
  return (
    <div id={PRINT_ID} style={{ display: 'none' }} aria-hidden="true">
      <div style={{ fontSize: '9pt', color: '#4b5563' }}>{shopName}</div>
      <h1 style={{ fontSize: '16pt', margin: '4px 0' }}>O‘zaro hisob-kitoblar dalolatnomasi (akt-sverka)</h1>
      <div style={{ lineHeight: 1.6, marginBottom: 10 }}>
        <div>Ta’minotchi: <strong>{supplier.name}</strong>{supplier.tax_id ? ` (STIR ${supplier.tax_id})` : ''}</div>
        {supplier.legal_name && <div>Yuridik nomi: {supplier.legal_name}</div>}
        <div>Davr: {period}</div>
      </div>
      <table>
        <thead>
          <tr><th>Sana</th><th>Amal</th><th>Hujjat</th><th>Qarz oshdi</th><th>Qarz kamaydi</th><th>Qoldiq</th><th>Izoh</th></tr>
        </thead>
        <tbody>
          {Object.entries(statement.opening).map(([currency, value]) => (
            <tr key={`open-${currency}`}><td>{formatDate(statement.date_from)}</td><td>Davr boshidagi qoldiq</td><td /><td /><td />
              <td className="text-right">{moneyOf(tiyin(value), currency)}</td><td /></tr>
          ))}
          {statement.rows.map(row => {
            const { increase, decrease } = statementColumns(row);
            return (
              <tr key={row.id}>
                <td>{formatDateTime(row.occurred_at)}</td>
                <td>{row.kind_label}{row.method_label ? ` (${row.method_label})` : ''}</td>
                <td>{row.document_number}</td>
                <td className="text-right">{increase != null ? moneyOf(increase, row.currency) : ''}</td>
                <td className="text-right">{decrease != null ? moneyOf(decrease, row.currency) : ''}</td>
                <td className="text-right">{moneyOf(tiyin(row.balance_after), row.currency)}</td>
                <td>{row.note}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="invoice-summary-block" style={{ marginTop: 10, textAlign: 'right', lineHeight: 1.6 }}>
        {Object.entries(statement.closing).map(([currency, value]) => (
          <div key={currency}>
            Davr oxirida ({currency}): <strong>{moneyOf(Math.abs(tiyin(value)), currency)}</strong>
            {tiyin(value) > 0 ? ' — do‘kon ta’minotchiga qarzdor' : tiyin(value) < 0 ? ' — ta’minotchida do‘kon avansi' : ''}
          </div>
        ))}
      </div>
      <div className="invoice-signatures-block" style={{ display: 'flex', gap: 24, marginTop: 36 }}>
        {['Do‘kon vakili', 'Ta’minotchi vakili'].map(label => (
          <div key={label} style={{ flex: 1 }}>
            <div style={{ borderBottom: '1px solid #111827', height: 28 }} />
            <div style={{ fontSize: '9pt', color: '#4b5563', marginTop: 4 }}>{label} (F.I.Sh., imzo, muhr)</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatementBody({ supplier, canPay, onPay, onChanged, refreshKey }) {
  const toast = useToast();
  const { activeTenant } = useTenant();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [result, setResult] = useState({ key: null, statement: null, error: null });
  const [correcting, setCorrecting] = useState(false);
  const [revision, setRevision] = useState(0);
  const owner = Boolean(activeTenant?.is_owner);
  const params = { date_from: dateFrom, date_to: dateTo };
  const requestKey = JSON.stringify([supplier.id, dateFrom, dateTo, revision, refreshKey]);

  useEffect(() => {
    // A newer period or a refresh cancels the older request, so it cannot overwrite it.
    const controller = new AbortController();
    suppliersApi.ledger(supplier.id, { date_from: dateFrom, date_to: dateTo }, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult({ key: requestKey, statement: data, error: null }); })
      .catch(error => {
        if (!controller.signal.aborted) setResult(current => ({ key: requestKey, statement: current.statement, error }));
      });
    return () => controller.abort();
  }, [requestKey, supplier.id, dateFrom, dateTo]);
  const { statement, error } = result;
  const loading = result.key !== requestKey;

  const onExcel = async () => {
    try {
      const blob = await suppliersApi.exportLedger(supplier.id, params);
      downloadFile(blob, `ilbi-akt-sverka-${supplier.id}-${dateTo || shopDayKey()}.xlsx`);
    } catch (err) { toast.error(err.message); }
  };
  const period = `${dateFrom ? formatDate(dateFrom) : 'boshidan'} — ${dateTo ? formatDate(dateTo) : 'bugungacha'}`;

  return (
    <div style={{ display: 'grid', gap: 12 }} data-testid="supplier-statement">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 12 }}>Dan</span>
            <input className="input-field" type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} aria-label="Davr boshi" />
          </label>
          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 12 }}>Gacha</span>
            <input className="input-field" type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} aria-label="Davr oxiri" />
          </label>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {canPay && <button type="button" className="btn btn-primary" onClick={onPay}><Wallet size={16} /> To‘lash</button>}
          <button type="button" className="btn btn-secondary" onClick={onExcel} disabled={!statement}><FileSpreadsheet size={16} /> Excel</button>
          <button type="button" className="btn btn-secondary" disabled={!statement}
            onClick={() => printInvoiceA4(PRINT_ID, `ILBI akt-sverka ${supplier.name}`)}>
            <Printer size={16} /> Chop etish (A4)
          </button>
          {owner && (
            <button type="button" className="btn btn-secondary" onClick={() => setCorrecting(value => !value)}>
              <PenLine size={16} /> Tuzatish
            </button>
          )}
        </div>
      </div>
      {owner && correcting && (
        <CorrectionForm
          supplier={supplier}
          onClose={() => setCorrecting(false)}
          onDone={() => { setCorrecting(false); setRevision(value => value + 1); onChanged(); }}
        />
      )}
      {error && <div role="alert" className="glass-card" style={{ padding: 12 }}>{error.message}</div>}
      {loading && !statement && <div style={{ display: 'grid', placeItems: 'center', padding: 24 }}><IlbiLoader size={40} inline /></div>}
      {statement && (
        <>
          <div className="glass-card" style={{ padding: 12, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <TotalsLine label="Davr boshida" totals={statement.opening} signed />
            <TotalsLine label="Qarz oshdi" totals={statement.increase} />
            <TotalsLine label="Qarz kamaydi" totals={statement.decrease} />
            <TotalsLine label="Davr oxirida" totals={statement.closing} signed />
          </div>
          <div className="table-responsive" style={{ maxHeight: 420, overflow: 'auto' }}>
            <table className="data-table" data-testid="statement-rows">
              <thead>
                <tr><th>Sana</th><th>Amal</th><th>Hujjat</th><th>Qarz oshdi</th><th>Qarz kamaydi</th><th>Qoldiq</th><th>Izoh</th><th>Yozdi</th></tr>
              </thead>
              <tbody>
                {!statement.rows.length && (
                  <tr><td colSpan={8} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>Bu davrda hisob-kitob yo‘q.</td></tr>
                )}
                {statement.rows.map(row => {
                  const { increase, decrease } = statementColumns(row);
                  return (
                    <tr key={row.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(row.occurred_at)}</td>
                      <td>{row.kind_label}{row.method_label ? <div><small style={{ color: 'var(--text-muted)' }}>{row.method_label}</small></div> : null}</td>
                      <td>{row.document_number || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{increase != null ? moneyOf(increase, row.currency) : ''}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{decrease != null ? moneyOf(decrease, row.currency) : ''}</td>
                      <td style={{ whiteSpace: 'nowrap' }}><SignedMoney value={row.balance_after} currency={row.currency} /></td>
                      <td>{row.note}</td>
                      <td>{row.created_by_name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <StatementPrintSheet statement={statement} shopName={activeTenant?.name || ''} period={period} />
        </>
      )}
    </div>
  );
}

/** A supplier's reconciliation statement ("akt-sverka") with print, Excel and owner corrections. */
export default function SupplierStatementModal({ supplier, canPay, onPay, onClose, onChanged, refreshKey = 0 }) {
  return (
    <Modal isOpen={Boolean(supplier)} onClose={onClose} title={supplier ? `Hisob-kitob: ${supplier.name}` : ''} maxWidth={1080}>
      {supplier && (
        <StatementBody key={supplier.id} supplier={supplier} canPay={canPay} onPay={onPay} onChanged={onChanged} refreshKey={refreshKey} />
      )}
    </Modal>
  );
}
