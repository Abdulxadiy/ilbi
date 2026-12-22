import { useEffect, useState } from 'react';
import { documentsApi, suppliersApi } from '../../../api/client';
import { useTenant } from '../../../context/TenantContext';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../hooks/useAuth';
import { localStore } from '../../../utils/brandStorage';
import { formatDate } from '../../../utils/displayFormat';
import { getOrCreateRequestKey } from '../../../utils/requestKey';
import Modal from '../../common/Modal';
import { usePermission } from '../documents/usePermission';
import {
  CURRENCIES, METHODS, amountInput, amountsText, balanceEntries, balanceText, moneyOf, paymentPayload, paymentProblems,
  remainingTotals,
} from './supplierMoney';

function firstOwed(supplier, document) {
  const left = Object.keys(remainingTotals(document));
  if (left.length) return left[0];
  const owed = balanceEntries(supplier?.balances).find(entry => entry.owed);
  return owed?.currency || 'UZS';
}

/** Only the supplier owes: the money to write is most likely what they give back. */
function owesUsOnly(supplier) {
  const entries = balanceEntries(supplier?.balances);
  return entries.length > 0 && entries.every(entry => !entry.owed);
}

function PaymentForm({ supplier, document, onClose, onPaid }) {
  const toast = useToast();
  const can = usePermission();
  const { user } = useAuth();
  const { activeTenant } = useTenant();
  const [direction, setDirection] = useState(() => (!document && owesUsOnly(supplier) ? 'refund' : 'payment'));
  const [currency, setCurrency] = useState(() => (!document && owesUsOnly(supplier) ? balanceEntries(supplier.balances)[0].currency : firstOwed(supplier, document)));
  const [amount, setAmount] = useState(() => (document ? remainingTotals(document)[firstOwed(supplier, document)] || '' : ''));
  const [method, setMethod] = useState(() => (can('cashbox.record_expense') ? 'cash' : 'card'));
  const [documentId, setDocumentId] = useState(document ? String(document.id) : '');
  const [note, setNote] = useState('');
  const [openDocuments, setOpenDocuments] = useState(document ? [document] : []);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const cashAllowed = can(direction === 'payment' ? 'cashbox.record_expense' : 'cashbox.record_income');
  const storageKey = `ilbi_supplier_payment:${user?.id}:${activeTenant?.id}:${supplier.id}`;

  useEffect(() => {
    // The supplier's unpaid intakes, oldest debts first, to name the one being paid.
    if (document) return undefined;
    const controller = new AbortController();
    documentsApi.list(
      { supplier_id: supplier.id, kind: 'intake', status: 'completed', payment: 'open', page: 1, page_size: 100 },
      { signal: controller.signal },
    )
      .then(data => { if (!controller.signal.aborted) setOpenDocuments([...(data.results || [])].reverse()); })
      .catch(() => {});
    return () => controller.abort();
  }, [document, supplier.id]);

  // The whole debt (or what the supplier owes us) in the chosen currency, one press away.
  const whole = document ? null : balanceEntries(supplier.balances).find(entry => entry.currency === currency && entry.owed === (direction === 'payment'));
  const chosen = openDocuments.find(item => String(item.id) === documentId);
  const pickDocument = value => {
    setDocumentId(value);
    const picked = openDocuments.find(item => String(item.id) === value);
    const left = picked ? remainingTotals(picked) : {};
    const [leftCurrency] = Object.keys(left);
    if (leftCurrency) {
      setCurrency(leftCurrency);
      setAmount(left[leftCurrency]);
    }
  };

  const submit = async event => {
    event.preventDefault();
    const problems = paymentProblems({ amount, currency, method });
    if (method === 'cash' && !cashAllowed) problems.method = 'Naqd pul uchun kassa ruxsati kerak. Boshqa usulni tanlang.';
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const body = paymentPayload({ direction, amount, currency, method, documentId: direction === 'payment' ? documentId : '', note });
    setBusy(true);
    try {
      // A lost answer is sent again with the same key, so the payment is never written twice.
      const entry = await suppliersApi.pay(supplier.id, { ...body, idempotency_key: getOrCreateRequestKey(storageKey, body) });
      localStore.removeItem(storageKey);
      toast.success(`${direction === 'payment' ? 'To‘lov' : 'Qaytgan pul'} yozildi. ${balanceText(entry.balances)}.`);
      onPaid(entry);
    } catch (error) {
      if (error.status && error.status < 500) localStore.removeItem(storageKey);
      setErrors(error.data && typeof error.data === 'object' ? error.data : {});
      toast.error(error.message);
    } finally { setBusy(false); }
  };

  const fieldError = name => errors[name] && <small className="field-error" role="alert">{String(errors[name])}</small>;
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid="supplier-payment-form">
      <div className="glass-card" style={{ padding: 12, display: 'grid', gap: 4 }}>
        <strong>{supplier.name}</strong>
        <span data-testid="payment-balance">Hozirgi holat: {balanceText(supplier.balances)}</span>
      </div>
      <div role="radiogroup" aria-label="Amal turi" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {[['payment', 'Ta’minotchiga to‘lov'], ['refund', 'Ta’minotchi pul qaytardi']].map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={direction === value}
            className={direction === value ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 12px' }}
            onClick={() => setDirection(value)}>
            {label}
          </button>
        ))}
      </div>
      {direction === 'payment' && (
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Qaysi kirim uchun</span>
          <select className="input-field" value={documentId} onChange={event => pickDocument(event.target.value)} disabled={Boolean(document)}>
            <option value="">Eng eski qarzdan boshlab (avtomatik)</option>
            {openDocuments.map(item => (
              <option key={item.id} value={String(item.id)}>
                {item.display_number} · {formatDate(item.completed_at || item.created_at)} · qoldi {amountsText(remainingTotals(item))}
              </option>
            ))}
          </select>
          {chosen?.payment_due_on && <small style={{ color: 'var(--text-muted)' }}>To‘lov muddati: {formatDate(chosen.payment_due_on)}</small>}
          {fieldError('document_id')}
        </label>
      )}
      <div style={{ display: 'grid', gap: 12, alignItems: 'start', gridTemplateColumns: 'minmax(160px, 2fr) minmax(110px, 1fr)' }}>
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Summa *</span>
          <input className="input-field" inputMode="decimal" value={amount} autoFocus aria-label="Summa"
            onChange={event => { const next = amountInput(event.target.value); if (next !== null) setAmount(next); }} />
          {fieldError('amount')}
          {whole && !documentId && (
            <button type="button" className="btn btn-secondary" style={{ justifySelf: 'start', padding: '4px 10px', fontSize: 12.5 }}
              onClick={() => setAmount((Math.abs(whole.amount) / 100).toFixed(2))}>
              Hammasi: {moneyOf(Math.abs(whole.amount), whole.currency)}
            </button>
          )}
        </label>
        <label style={{ display: 'grid', gap: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Valyuta</span>
          <select className="input-field" value={currency} onChange={event => setCurrency(event.target.value)} aria-label="Valyuta">
            {CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
          {fieldError('currency')}
        </label>
      </div>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Usul</span>
        <select className="input-field" value={method} onChange={event => setMethod(event.target.value)} aria-label="To‘lov usuli">
          {METHODS.map(item => (
            <option key={item.value} value={item.value} disabled={item.value === 'cash' && !cashAllowed}>
              {item.label}{item.value === 'cash' && !cashAllowed ? ' (kassa ruxsati yo‘q)' : ''}
            </option>
          ))}
        </select>
        {method === 'cash' && (
          <small style={{ color: 'var(--text-muted)' }}>
            {direction === 'payment'
              ? 'Naqd pul ochiq kassa smenasidan “Ta’minotchiga to‘lov” xarajati bo‘lib yoziladi.'
              : 'Naqd pul ochiq kassa smenasiga “Ta’minotchidan qaytgan pul” kirimi bo‘lib yoziladi.'}
          </small>
        )}
        {fieldError('method')}
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Izoh</span>
        <input className="input-field" value={note} maxLength={2000} onChange={event => setNote(event.target.value)}
          placeholder="Masalan: to‘lov topshiriqnomasi raqami" />
        {fieldError('note')}
      </label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Yozilmoqda…' : direction === 'payment' ? 'To‘lovni yozish' : 'Qaytgan pulni yozish'}
        </button>
      </div>
    </form>
  );
}

/** Pay a supplier, or record money they gave back. ``document`` names the intake being paid. */
export default function SupplierPaymentModal({ supplier, document = null, onClose, onPaid }) {
  return (
    <Modal isOpen={Boolean(supplier)} onClose={onClose} title="Ta’minotchi bilan hisob-kitob" maxWidth={520}>
      {supplier && (
        <PaymentForm key={`${supplier.id}-${document?.id || ''}`} supplier={supplier} document={document} onClose={onClose} onPaid={onPaid} />
      )}
    </Modal>
  );
}
