import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import IlbiLoader from '../common/IlbiLoader';
import { stockAnalysisApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';

const FIELDS = [
  { key: 'history_days', label: 'O‘rtacha sotuv, oxirgi necha kun', min: 7, max: 180, hint: 'Shu kunlardagi sotuv kunlik o‘rtachani beradi (tovar tugagan kunlarsiz).' },
  { key: 'lead_days', label: 'Yetkazib berish, kun', min: 0, max: 90, hint: 'Buyurtmadan tovar kelguncha. Tovar o‘zinikini qo‘ymagan bo‘lsa, shu ishlatiladi.' },
  { key: 'cover_days', label: 'Buyurtma necha kunga yetsin', min: 1, max: 180, hint: 'Tovar kelgandan keyin keyingi buyurtmagacha.' },
];

/** The shop's planning rule for the recommended order and the frozen-money norm. */
export default function PlanningSettingsDialog({ onClose, onSaved }) {
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    stockAnalysisApi.getSettings({ signal: controller.signal })
      .then(answer => { setSettings(answer); setForm(Object.fromEntries(FIELDS.map(field => [field.key, String(answer[field.key])]))); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, []);

  const problem = FIELDS.map(field => {
    const value = Number(form[field.key]);
    if (form[field.key] === '' || !Number.isInteger(value) || value < field.min || value > field.max) {
      return `${field.label}: ${field.min}–${field.max} oralig‘ida butun son.`;
    }
    return '';
  }).find(Boolean) || '';

  const save = async event => {
    event.preventDefault();
    const changes = Object.fromEntries(FIELDS.filter(field => Number(form[field.key]) !== settings[field.key]).map(field => [field.key, Number(form[field.key])]));
    if (!Object.keys(changes).length) { onClose(); return; }
    setBusy(true);
    setError('');
    try {
      const saved = await stockAnalysisApi.saveSettings(changes);
      toast.success('Buyurtma sozlamalari saqlandi.');
      onSaved?.(saved);
      onClose();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  const readOnly = settings && !settings.can_manage;
  return (
    <Modal isOpen onClose={onClose} title="Buyurtma qanday hisoblanadi" maxWidth={560}>
      {!settings && !error && <div style={{ padding: 24, textAlign: 'center' }}><IlbiLoader size={36} inline /></div>}
      {!settings && error && <div role="alert" className="field-error">{error}</div>}
      {settings && (
        <form onSubmit={save} style={{ display: 'grid', gap: 14 }} data-testid="planning-settings">
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            Norma = kunlik o‘rtacha sotuv × (yetkazib berish kunlari + buyurtma yetadigan kunlar). Tovarga minimal qoldiq qo‘yilgan bo‘lsa, norma undan kam bo‘lmaydi. Hozir {settings.norms_count} ta tovarda minimal qoldiq bor.
          </p>
          {FIELDS.map(field => (
            <label key={field.key} style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{field.label}</span>
              <input className="input-field" inputMode="numeric" value={form[field.key] ?? ''} disabled={readOnly} aria-label={field.label}
                onChange={event => { if (/^\d{0,3}$/.test(event.target.value)) setForm(old => ({ ...old, [field.key]: event.target.value })); }} />
              <small style={{ color: 'var(--text-muted)' }}>{field.hint}</small>
            </label>
          ))}
          {(error || (!readOnly && problem)) && <div role="alert" className="field-error">{error || problem}</div>}
          {readOnly && <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>O‘zgartirish uchun “Minimal qoldiq va buyurtma sozlamalari” ruxsati kerak.</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
            {!readOnly && <button type="submit" className="btn btn-primary" disabled={busy || Boolean(problem)}>{busy ? 'Saqlanmoqda...' : 'Saqlash'}</button>}
          </div>
        </form>
      )}
    </Modal>
  );
}
