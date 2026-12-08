import React, { useEffect, useId, useState } from 'react';
import { AlertTriangle, Check, Save, ShoppingCart } from 'lucide-react';
import { salesApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { CART_ALERT_TARGETS, cartAlertHints } from '../../utils/cartAlert';

// Where the till reports a cart emptied without a sale (F-16). It is kept apart from the shop's
// other settings, in the cloud, and saved with its own button.
export default function CartAlertSettings() {
  const toast = useToast();
  const labelId = useId();
  const [settings, setSettings] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    salesApi.getPosSettings({ signal: controller.signal })
      .then((result) => { setSettings(result); setLoadError(''); })
      .catch((error) => { if (error.name !== 'AbortError') setLoadError(error.message || 'Kassa sozlamasini yuklab bo‘lmadi.'); });
    return () => controller.abort();
  }, []);

  const target = draft ?? settings?.cart_alert_target ?? 'none';
  const canManage = Boolean(settings?.can_manage);
  const hints = settings ? cartAlertHints(target, settings) : [];

  const save = async () => {
    setSaving(true);
    try {
      const result = await salesApi.updatePosSettings({ cart_alert_target: target });
      setSettings(result);
      setDraft(null);
      toast.success('To‘lovsiz savat xabari sozlamasi saqlandi.');
    } catch (error) {
      toast.error(error.data?.cart_alert_target?.[0] || error.message || 'Sozlamani saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass-card" data-testid="cart-alert-settings" data-search-anchor="services-cart-alert" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <ShoppingCart size={20} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
        <div>
          <h3 id={labelId} style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            To‘lovsiz tozalangan savat haqida xabar
          </h3>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
            Kassada savat to‘lovsiz tozalansa yoki tovarlar birma-bir olib tashlanib savat bo‘shasa, undagi tovarlar,
            kassir va vaqt Telegramga yuboriladi. Har bir holat baribir audit jurnaliga yoziladi.
          </div>
        </div>
      </div>

      {loadError ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--accent-rose)' }}>{loadError}</div>
      ) : !settings ? (
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Yuklanmoqda...</div>
      ) : (
        <>
          <div role="radiogroup" aria-labelledby={labelId} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            {CART_ALERT_TARGETS.map((option) => {
              const checked = target === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={!canManage || saving}
                  onClick={() => setDraft(option.value === settings.cart_alert_target ? null : option.value)}
                  style={{
                    padding: '14px 16px',
                    borderRadius: 12,
                    border: checked ? '2px solid var(--primary)' : '1px solid var(--border-subtle)',
                    background: checked ? 'var(--primary-light)' : 'var(--bg-surface)',
                    cursor: canManage ? 'pointer' : 'default',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    textAlign: 'left',
                    font: 'inherit',
                    opacity: !canManage && !checked ? 0.6 : 1,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: checked ? 'var(--primary)' : 'var(--text-primary)' }}>
                      {option.title}
                    </span>
                    <span
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 999,
                        border: `2px solid ${checked ? 'var(--primary)' : 'var(--border-subtle)'}`,
                        background: checked ? 'var(--primary)' : 'transparent',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {checked && <Check size={11} color="var(--text-on-primary)" />}
                    </span>
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.4 }}>{option.desc}</span>
                </button>
              );
            })}
          </div>

          {hints.map((hint) => (
            <div key={hint} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: 'var(--accent-amber)', lineHeight: 1.5 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{hint}</span>
            </div>
          ))}

          {canManage ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={draft === null || saving}
                onClick={save}
                style={{ padding: '10px 24px', fontSize: 14, fontWeight: 700 }}
              >
                <Save size={16} />
                <span>{saving ? 'Saqlanmoqda...' : 'Savat xabarini saqlash'}</span>
              </button>
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Bu sozlamani faqat do‘kon sozlamalarini boshqarish huquqi bor xodim o‘zgartiradi.
            </div>
          )}
        </>
      )}
    </div>
  );
}
