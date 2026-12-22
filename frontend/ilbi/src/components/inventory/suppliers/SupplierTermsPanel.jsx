import { ArrowRight } from 'lucide-react';
import { formatDate } from '../../../utils/displayFormat';
import { CURRENCIES, METHODS, amountInput, amountsText, balanceEntries, moneyOf, remainingTotals } from './supplierMoney';
import { TERMS, balanceAfter, methodLabel, termsLabel } from './supplierTerms';
import './supplierTerms.css';

/** What the shop and a supplier owe each other, in words and colour: «qarzimiz» or «haqqimiz». */
export function BalanceWords({ balances }) {
  const entries = balanceEntries(balances);
  if (!entries.length) return <strong data-tone="clear">hisob toza</strong>;
  return entries.map(entry => (
    <strong key={entry.currency} data-tone={entry.owed ? 'owed' : 'advance'}>
      {entry.owed ? 'qarzimiz' : 'haqqimiz'} {moneyOf(Math.abs(entry.amount), entry.currency)}
    </strong>
  ));
}

/**
 * «Ta’minotchi bilan hisob» of an intake that is being written: on credit, paid at once or part
 * paid, with the supplier's balance now and after saving. Paying needs ``canPay``; without it the
 * goods go onto credit and only the due date can be set.
 */
export default function SupplierTermsPanel({ header, onChange, supplier, totals, canPay, canCash }) {
  const terms = header.paymentTerms;
  const pays = canPay && (terms === 'paid' || terms === 'partial');
  const choose = value => onChange({
    paymentTerms: value,
    ...(value !== 'credit' && !header.paymentMethod ? { paymentMethod: canCash ? 'cash' : 'card' } : {}),
    ...(value === 'partial' && !header.paidNowAmount
      ? { paidNowCurrency: Object.keys(totals).find(currency => totals[currency] > 0) || header.paidNowCurrency } : {}),
  });
  if (!header.supplierId) {
    return (
      <section className="glass-card supplier-terms" aria-label="Ta’minotchi bilan hisob" data-testid="supplier-terms">
        <p className="supplier-terms-hint">Nasiyaga yoki naqdga olinganini belgilash uchun ta’minotchini tanlang. Ta’minotchisiz qabul qarz hisobiga yozilmaydi.</p>
      </section>
    );
  }
  return (
    <section className="glass-card supplier-terms" aria-label="Ta’minotchi bilan hisob" data-testid="supplier-terms">
      <div className="supplier-terms-field">
        <span>Tovar qanday olindi</span>
        {canPay ? (
          <div role="radiogroup" aria-label="Tovar qanday olindi" className="supplier-terms-choice">
            {TERMS.map(item => (
              <button key={item.value} type="button" role="radio" aria-checked={terms === item.value} data-terms={item.value}
                onClick={() => choose(item.value)}>{item.label}</button>
            ))}
          </div>
        ) : <strong className="supplier-terms-fixed">{termsLabel(terms)}</strong>}
      </div>
      {pays && terms === 'partial' && (
        <div className="supplier-terms-field">
          <span>Hozir to‘landi</span>
          <div className="supplier-terms-sum">
            <input className="input-field" inputMode="decimal" value={header.paidNowAmount} aria-label="Hozir to‘langan summa" placeholder="0"
              onChange={event => { const next = amountInput(event.target.value); if (next !== null) onChange({ paidNowAmount: next }); }} />
            <select className="input-field" value={header.paidNowCurrency} aria-label="To‘langan summa valyutasi"
              onChange={event => onChange({ paidNowCurrency: event.target.value })}>
              {CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        </div>
      )}
      {pays && (
        <label className="supplier-terms-field">
          <span>Pul qayerdan</span>
          <select className="input-field" value={header.paymentMethod} aria-label="Pul qayerdan to‘landi"
            onChange={event => onChange({ paymentMethod: event.target.value })}>
            {METHODS.map(item => (
              <option key={item.value} value={item.value} disabled={item.value === 'cash' && !canCash}>
                {item.label}{item.value === 'cash' && !canCash ? ' (kassa ruxsati yo‘q)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {terms !== 'paid' && (
        <label className="supplier-terms-field">
          <span>To‘lov muddati</span>
          <input className="input-field" type="date" value={header.paymentDueOn} aria-label="To‘lov muddati"
            onChange={event => onChange({ paymentDueOn: event.target.value })} />
        </label>
      )}
      {supplier?.balances && (
        <div className="supplier-terms-balance" data-testid="supplier-terms-balance">
          <span>Hozir: <BalanceWords balances={supplier.balances} /></span>
          <ArrowRight size={15} aria-hidden="true" />
          <span>Saqlangach: <BalanceWords balances={balanceAfter(supplier.balances, header, totals)} /></span>
        </div>
      )}
      {pays && header.paymentMethod === 'cash' && (
        <p className="supplier-terms-hint">Pul ochiq kassa smenasidan «Ta’minotchiga to‘lov» chiqimi bo‘lib o‘zi yoziladi.</p>
      )}
    </section>
  );
}

/** The same strip on a saved intake: how it was taken, what is paid and left, the balance today. */
export function SupplierTermsSummary({ document, supplier, showCost }) {
  if (!document?.payment_status) return null;
  const left = showCost ? remainingTotals(document) : {};
  const items = [
    ['Tovar qanday olindi', `${termsLabel(document.payment_terms)}${document.payment_method ? ` · ${methodLabel(document.payment_method)}` : ''}`],
    showCost && ['To‘langan', amountsText(document.paid_totals) === '—' ? '0' : amountsText(document.paid_totals)],
    showCost && Object.keys(left).length > 0 && ['Qoldi', amountsText(left)],
    document.payment_due_on && document.payment_status !== 'paid' && ['To‘lov muddati', formatDate(document.payment_due_on)],
  ].filter(Boolean);
  return (
    <section className="glass-card supplier-terms" aria-label="Ta’minotchi bilan hisob" data-testid="supplier-terms-summary">
      {items.map(([label, value]) => (
        <div key={label} className="supplier-terms-field"><span>{label}</span><strong className="supplier-terms-fixed">{value}</strong></div>
      ))}
      {supplier?.balances && (
        <div className="supplier-terms-balance"><span>{supplier.name} bilan hisob: <BalanceWords balances={supplier.balances} /></span></div>
      )}
    </section>
  );
}
