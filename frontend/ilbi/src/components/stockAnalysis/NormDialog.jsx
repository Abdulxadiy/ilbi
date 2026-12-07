import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import IlbiLoader from '../common/IlbiLoader';
import { stockAnalysisApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { daysText, estimateText, quantityText } from '../../utils/stockAnalysis';

const decimalInput = value => (/^\d{0,11}([.,]\d{0,3})?$/.test(value) ? value.replace(',', '.') : null);
const wholeInput = value => (/^\d{0,3}$/.test(value) ? value : null);

/**
 * One product's stock norm (F-09): the minimum that puts it on the shortage list and the days a
 * delivery takes. Empty fields mean the shop-wide rule. People without the right only read it.
 */
export default function NormDialog({ productVariantId, onClose, onSaved }) {
  const toast = useToast();
  const [norm, setNorm] = useState(null);
  const [form, setForm] = useState({ min: '', lead: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    stockAnalysisApi.getNorm(productVariantId, { signal: controller.signal })
      .then(answer => {
        setNorm(answer);
        setForm({ min: answer.min_quantity === null ? '' : String(Number(answer.min_quantity)), lead: answer.lead_days === null ? '' : String(answer.lead_days) });
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [productVariantId]);

  const save = async event => {
    event.preventDefault();
    if (norm.unit === 'dona' && form.min.includes('.') && Number(form.min) % 1) {
      setError('“Dona” tovar uchun minimal qoldiq butun son bo‘lishi kerak.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await stockAnalysisApi.saveNorm(productVariantId, {
        min_quantity: form.min === '' ? null : form.min,
        lead_days: form.lead === '' ? null : Number(form.lead),
      });
      setNorm(saved);
      toast.success('Saqlandi. Kamomad ro‘yxati va buyurtma tavsiyasi shu me’yor bilan hisoblanadi.');
      onSaved?.(saved);
      onClose();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  const readOnly = norm && !norm.can_manage;
  return (
    <Modal isOpen onClose={onClose} title="Tovar me’yori" maxWidth={520}>
      {!norm && !error && <div style={{ padding: 24, textAlign: 'center' }}><IlbiLoader size={36} inline /></div>}
      {!norm && error && <div role="alert" className="field-error">{error}</div>}
      {norm && (
        <form onSubmit={save} style={{ display: 'grid', gap: 14 }} data-testid="norm-dialog">
          <div>
            <strong style={{ fontSize: 16 }}>{norm.name}</strong>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
              Qoldiq: {quantityText(norm.stock, norm.unit)} · kunlik o‘rtacha sotuv {estimateText(norm.average, norm.unit)}
              {' '}(oxirgi {norm.history_days} kun) · {daysText(norm.days_left) === '—' ? 'sotilmayapti' : `${daysText(norm.days_left)}ga yetadi`}
            </div>
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Minimal qoldiq ({norm.unit})</span>
              <input className="input-field" inputMode="decimal" value={form.min} disabled={readOnly} aria-label="Minimal qoldiq"
                placeholder="Qo‘yilmagan" onChange={event => { const next = decimalInput(event.target.value); if (next !== null) setForm(old => ({ ...old, min: next })); }} />
              <small style={{ color: 'var(--text-muted)' }}>Qoldiq shu miqdorga tushganda tovar kamomad ro‘yxatiga va Telegram hisobotiga chiqadi.</small>
            </label>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Yetkazib berish, kun</span>
              <input className="input-field" inputMode="numeric" value={form.lead} disabled={readOnly} aria-label="Yetkazib berish kunlari"
                placeholder={`Umumiy: ${norm.default_lead_days}`} onChange={event => { const next = wholeInput(event.target.value); if (next !== null) setForm(old => ({ ...old, lead: next })); }} />
              <small style={{ color: 'var(--text-muted)' }}>Buyurtmadan tovar kelguncha. Bo‘sh — do‘kon sozlamasi ({norm.default_lead_days} kun).</small>
            </label>
          </div>
          <div className="glass-card" style={{ padding: 12, fontSize: 13, display: 'grid', gap: 4 }}>
            <span>Norma hozir: <strong>{estimateText(norm.norm, norm.unit)}</strong> = kunlik o‘rtacha × ({norm.lead_days ?? norm.default_lead_days} + {norm.cover_days} kun){norm.min_quantity !== null ? ', minimaldan kam emas' : ''}.</span>
            <span>Buyurtma tavsiyasi: <strong>{quantityText(norm.order, norm.unit)}</strong>.</span>
          </div>
          {error && <div role="alert" className="field-error">{error}</div>}
          {readOnly && <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>O‘zgartirish uchun “Minimal qoldiq va buyurtma sozlamalari” ruxsati kerak.</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
            {!readOnly && (form.min !== '' || form.lead !== '') && (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setForm({ min: '', lead: '' })}>Tozalash</button>
            )}
            {!readOnly && <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saqlanmoqda...' : 'Saqlash'}</button>}
          </div>
        </form>
      )}
    </Modal>
  );
}
