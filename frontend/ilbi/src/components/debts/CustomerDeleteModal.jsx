import { useEffect, useState } from 'react';
import { AlertTriangle, Archive, Trash2 } from 'lucide-react';
import { salesApi } from '../../api/client';
import Modal from '../common/Modal';
import IlbiLoader from '../common/IlbiLoader';
import { formatNumber } from '../../utils/displayFormat';

const noteStyle = {
  display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 14px', borderRadius: 'var(--radius-xs)',
  fontSize: 13, lineHeight: 1.5,
};

/**
 * Deleting a customer for good (owner or deputy). The server decides how: a customer
 * with no receipts and no debt payments is removed completely; otherwise the receipts
 * and payments stay (cash shifts and reports keep their sums, a receipt keeps the name it
 * was printed with) and the customer loses name, phone and note and leaves every list.
 * Archiving is offered beside it, because it keeps everything and can be undone.
 */
export default function CustomerDeleteModal({ customer, onClose, onDeleted, onArchive }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [saving, setSaving] = useState(false);
  const customerId = customer?.id;

  useEffect(() => {
    if (!customerId) return undefined;
    // The page gives each customer its own key, so plan and tick start empty here.
    const controller = new AbortController();
    salesApi.getCounterpartyDeletePlan(customerId, { signal: controller.signal })
      .then(value => setPlan(value))
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [customerId]);

  async function remove() {
    if (!plan || plan.blocker || !understood) return;
    setSaving(true); setError('');
    try {
      const result = await salesApi.deleteCounterpartyForGood(customerId);
      onDeleted?.(result);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  const close = () => { if (!saving) onClose(); };
  const canArchive = Boolean(plan) && customer?.is_active !== false && !plan.blocker;

  return (
    <Modal isOpen={Boolean(customer)} title="Mijozni butunlay o‘chirish" maxWidth={560} onClose={close}>
      <div data-customer-delete style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ ...noteStyle, background: 'rgba(var(--danger-rgb), 0.08)', border: '1px solid rgba(var(--danger-rgb), 0.25)' }}>
          <AlertTriangle size={18} style={{ color: 'var(--accent-rose)', flexShrink: 0, marginTop: 1 }} />
          <span>
            <strong>{customer?.name}</strong>{customer?.phone_number ? ` · ${customer.phone_number}` : ''}<br />
            Mijoz ro‘yxatdan ham, arxivdan ham butunlay yo‘qoladi. <b>Buni qaytarib bo‘lmaydi.</b>
          </span>
        </div>

        {!plan && !error && <IlbiLoader label="Mijoz tarixi tekshirilmoqda..." />}

        {plan?.blocker && <div role="alert" style={{ ...noteStyle, color: 'var(--accent-rose)', border: '1px solid rgba(var(--danger-rgb), 0.3)' }}>{plan.blocker}</div>}

        {plan && !plan.blocker && (
          <div data-delete-mode={plan.mode} style={{ ...noteStyle, background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', display: 'block' }}>
            {plan.mode === 'remove'
              ? <>Bu mijozda chek ham, qarz to‘lovi ham yo‘q: <b>to‘liq o‘chiriladi</b>, telefon raqami bo‘shaydi.</>
              : <>
                  Bu mijozda <b>{formatNumber(plan.sales_count)} ta chek</b> va <b>{formatNumber(plan.payments_count)} ta qarz to‘lovi</b> bor.
                  Mijozning ismi, telefoni va izohi o‘chadi, raqami bo‘shaydi. Kassa va hisobot summalari buzilmasligi uchun
                  cheklar va to‘lovlar «O‘chirilgan mijoz» nomi bilan qoladi (chekning o‘zida o‘sha paytdagi ism yozilgan).
                </>}
            {canArchive && <div style={{ marginTop: 8, color: 'var(--text-secondary)' }}>
              Tarixni to‘liq saqlab, mijozni faqat ro‘yxatdan olib qo‘ymoqchi bo‘lsangiz, «Arxivlash»ni tanlang: keyin qaytarsa bo‘ladi.
            </div>}
          </div>
        )}

        {plan && !plan.blocker && (
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={understood} onChange={event => setUnderstood(event.target.checked)} />
            Tushundim, mijoz butunlay o‘chiriladi
          </label>
        )}

        {error && <div role="alert" style={{ color: 'var(--accent-rose)', fontSize: 13 }}>{error}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" disabled={saving} onClick={close}>Bekor qilish</button>
          {canArchive && onArchive && (
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => onArchive(customer)}>
              <Archive size={15} /> Arxivlash
            </button>
          )}
          {plan && !plan.blocker && (
            <button type="button" className="btn btn-danger" disabled={saving || !understood} onClick={remove}>
              <Trash2 size={15} /> {saving ? 'O‘chirilmoqda...' : 'Butunlay o‘chirish'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
