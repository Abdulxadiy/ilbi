import React, { useEffect, useId, useState } from 'react';
import { BadgePercent, Save } from 'lucide-react';
import { salesApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { formatPercent, limitProblem, limitPayload } from '../../utils/discounts.js';

// The most staff may take off one item at the till (F-03). The shop's owner has no limit.
// It lives with the till settings in the cloud and is saved with its own button.
export default function DiscountLimitSettings() {
  const toast = useToast();
  const inputId = useId();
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

  const saved = settings ? formatPercent(settings.max_discount_percent) : '';
  const value = draft ?? saved;
  const problem = draft === null ? '' : limitProblem(draft);
  const canManage = Boolean(settings?.can_manage);
  const changed = draft !== null && !problem && limitPayload(draft) !== limitPayload(saved);

  const save = async () => {
    setSaving(true);
    try {
      const result = await salesApi.updatePosSettings({ max_discount_percent: limitPayload(draft) });
      setSettings(result);
      setDraft(null);
      toast.success('Chegirma chegarasi saqlandi.');
    } catch (error) {
      toast.error(error.data?.max_discount_percent?.[0] || error.message || 'Sozlamani saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass-card" data-testid="discount-limit-settings" data-search-anchor="services-discount-limit" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <BadgePercent size={20} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Kassadagi chegirma chegarasi
          </h3>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
            «Chegirma berish» ruxsati bor xodim har bir tovarga ko‘pi bilan shu foizcha chegirma beradi: tovarning
            o‘z chegirmasi va chek chegirmasidan tushgan ulushi birga hisoblanadi. Do‘kon egasiga chegara yo‘q.
            0 bo‘lsa, xodimlar chegirma bera olmaydi.
          </div>
        </div>
      </div>

      {loadError ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--accent-rose)' }}>{loadError}</div>
      ) : !settings ? (
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Yuklanmoqda...</div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
            <label htmlFor={inputId} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text-secondary)' }}>
              Eng katta chegirma (foiz)
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <input
                  id={inputId}
                  className="input-field"
                  inputMode="decimal"
                  value={value}
                  disabled={!canManage || saving}
                  aria-invalid={Boolean(problem)}
                  onChange={(event) => setDraft(event.target.value)}
                  style={{ width: 110, textAlign: 'right' }}
                />
                <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>%</span>
              </span>
            </label>
            {canManage && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!changed || saving}
                onClick={save}
                style={{ padding: '10px 24px', fontSize: 14, fontWeight: 700 }}
              >
                <Save size={16} />
                <span>{saving ? 'Saqlanmoqda...' : 'Chegarani saqlash'}</span>
              </button>
            )}
          </div>
          {problem && <div role="alert" style={{ fontSize: 12.5, color: 'var(--accent-rose)' }}>{problem}</div>}
          {!canManage && (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Bu sozlamani faqat do‘kon sozlamalarini boshqarish huquqi bor xodim o‘zgartiradi.
            </div>
          )}
        </>
      )}
    </div>
  );
}
