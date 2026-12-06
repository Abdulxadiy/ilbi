import React, { useEffect, useId, useState } from 'react';
import { Pencil, ShieldCheck } from 'lucide-react';
import { salesApi } from '../../api/client';
import PriceInput from '../common/PriceInput';
import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../context/ConfirmContext';
import { formatDateTime } from '../../utils/displayFormat';
import { formatUzs, parseLimitInput } from '../../utils/debtLimit';

const box = {
  padding: 14,
  borderRadius: 'var(--radius-sm)',
  background: 'var(--bg-card)',
  border: '1px solid var(--border-card)',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};
const label = { fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700 };
const button = {
  padding: '7px 14px', borderRadius: 'var(--radius-xs)', fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', gap: 6,
};

// A customer's credit (nasiya) limit on their card (F-30). Everyone who opens the card sees it;
// only a user with "Mijoz qarz limiti" changes it. The server keeps the limit in the cloud.
export default function DebtLimitCard({ customer, onSaved }) {
  const toast = useToast();
  const confirm = useConfirm();
  const id = useId();
  const customerId = customer?.id;
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!customerId) return undefined;
    const controller = new AbortController();
    salesApi.getDebtLimit(customerId, { signal: controller.signal })
      .then((result) => { setState(result); setLoadError(''); })
      .catch((error) => { if (error.name !== 'AbortError') setLoadError(error.message || 'Limitni yuklab bo‘lmadi.'); });
    return () => controller.abort();
  }, [customerId, customer?.debt_balance_uzs]);

  const finish = (result, message) => {
    setState(result);
    setEditing(false);
    setFormError('');
    toast.success(message);
    onSaved?.(result.limit_uzs);
  };

  const save = async (event) => {
    event.preventDefault();
    const parsed = parseLimitInput(draft);
    if (parsed.error) { setFormError(parsed.error); return; }
    setSaving(true);
    try {
      finish(await salesApi.setDebtLimit(customerId, parsed.value), 'Nasiya limiti saqlandi.');
    } catch (error) {
      setFormError(error.data?.limit_uzs?.[0] || error.message || 'Limitni saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const accepted = await confirm({
      title: 'Limitni olib tashlash',
      message: `${customer.name} uchun nasiya limiti olib tashlansinmi? Shundan keyin unga nasiya cheklanmaydi.`,
      confirmText: 'Olib tashlash',
      type: 'warning',
    });
    if (!accepted) return;
    setSaving(true);
    try {
      finish(await salesApi.removeDebtLimit(customerId), 'Nasiya limiti olib tashlandi.');
    } catch (error) {
      setFormError(error.message || 'Limitni olib tashlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  if (!customerId) return null;
  const hasLimit = state && state.limit_uzs !== null;
  return (
    <section data-testid="debt-limit-card" aria-labelledby={`${id}-title`} style={box}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={16} style={{ color: 'var(--primary)' }} />
          <h3 id={`${id}-title`} style={{ ...label, margin: 0 }}>Nasiya limiti</h3>
        </div>
        {state?.can_manage && !editing && (
          <button
            type="button"
            onClick={() => { setDraft(hasLimit ? String(Number(state.limit_uzs)) : ''); setFormError(''); setEditing(true); }}
            style={{ ...button, border: '1px solid var(--border-subtle)', background: 'var(--bg-chip, rgba(255,255,255,0.06))', color: 'var(--text-primary)' }}
          >
            <Pencil size={13} />
            <span>{hasLimit ? 'Limitni o‘zgartirish' : 'Limit belgilash'}</span>
          </button>
        )}
      </div>

      {loadError && <div role="alert" style={{ fontSize: 12.5, color: 'var(--accent-rose)' }}>{loadError}</div>}
      {!state && !loadError && <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Yuklanmoqda…</div>}

      {state && !editing && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
          <div>
            <div style={label}>Limit</div>
            <div data-testid="debt-limit-value" style={{ fontSize: 16, fontWeight: 800, color: 'var(--text-primary)', marginTop: 2 }}>
              {hasLimit ? formatUzs(state.limit_uzs) : 'Belgilanmagan'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              {hasLimit
                ? Number(state.limit_uzs) === 0 ? 'Nasiya berilmaydi' : 'Shu summadan ortiq nasiya berilmaydi'
                : 'Nasiya cheklanmagan'}
            </div>
          </div>
          {hasLimit && (
            <div>
              <div style={label}>Yana berish mumkin</div>
              <div data-testid="debt-limit-available" style={{ fontSize: 16, fontWeight: 800, color: Number(state.available_uzs) > 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)', marginTop: 2 }}>
                {formatUzs(state.available_uzs)}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>Hozirgi qarz: {formatUzs(state.debt_uzs)}</div>
            </div>
          )}
          {hasLimit && state.updated_at && (
            <div>
              <div style={label}>Oxirgi o‘zgarish</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                {formatDateTime(state.updated_at)}{state.updated_by_name ? ` · ${state.updated_by_name}` : ''}
              </div>
            </div>
          )}
        </div>
      )}

      {editing && (
        <form onSubmit={save} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label htmlFor={`${id}-input`} style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>
            Eng ko‘p nasiya (UZS)
          </label>
          <PriceInput
            id={`${id}-input`}
            name="limit_uzs"
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setFormError(''); }}
            min={0}
            cur="UZS"
            aria-describedby={`${id}-hint`}
            aria-invalid={formError ? 'true' : undefined}
            autoFocus
          />
          <p id={`${id}-hint`} style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
            Kassada mijozning qarzi shu summadan oshadigan nasiya rad etiladi. 0 yozsangiz, nasiya umuman berilmaydi.
            Limitdan oshirib berishni faqat shu ruxsati bor xodim tasdiqlaydi va u audit jurnaliga yoziladi.
          </p>
          {formError && <div role="alert" style={{ fontSize: 12.5, color: 'var(--accent-rose)' }}>{formError}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {hasLimit && (
              <button type="button" disabled={saving} onClick={remove}
                style={{ ...button, marginRight: 'auto', border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--accent-rose)' }}>
                Limitni olib tashlash
              </button>
            )}
            <button type="button" disabled={saving} onClick={() => { setEditing(false); setFormError(''); }}
              style={{ ...button, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-secondary)' }}>
              Bekor qilish
            </button>
            <button type="submit" disabled={saving}
              style={{ ...button, border: 'none', background: 'var(--primary)', color: 'var(--text-on-primary)' }}>
              {saving ? 'Saqlanmoqda…' : 'Saqlash'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
