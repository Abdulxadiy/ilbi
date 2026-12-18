import React, { useEffect, useId, useState } from 'react';
import { AlertTriangle, Check, MessageSquare, Save } from 'lucide-react';
import { salesApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { MESSAGE_TARGETS, messageTargetHints, sharedGroupNote } from '../../utils/messageTargets';

const KINDS = [
  { field: 'sale_message_target', switchField: 'notify_on_sale', title: 'Har bir savdo xabari' },
  { field: 'debt_message_target', switchField: 'notify_on_debt', title: 'Nasiya ogohlantirishi' },
];

function Hint({ children }) {
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: 'var(--accent-amber)', lineHeight: 1.5, marginTop: 8 }}>
      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>{children}</span>
    </div>
  );
}

function TargetChoice({ kind, value, settings, disabled, onChange }) {
  const labelId = useId();
  const hints = messageTargetHints(value, settings, kind.switchField);
  return (
    <div>
      <div id={labelId} style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>{kind.title}</div>
      <div role="radiogroup" aria-labelledby={labelId} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
        {MESSAGE_TARGETS.map((option) => {
          const checked = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              style={{
                padding: '14px 16px',
                borderRadius: 12,
                border: checked ? '2px solid var(--primary)' : '1px solid var(--border-subtle)',
                background: checked ? 'var(--primary-light)' : 'var(--bg-surface)',
                cursor: disabled ? 'default' : 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                textAlign: 'left',
                font: 'inherit',
                opacity: disabled && !checked ? 0.6 : 1,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8 }}>
                <span style={{ fontSize: 13.5, fontWeight: 700, color: checked ? 'var(--primary)' : 'var(--text-primary)' }}>{option.title}</span>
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
      {hints.map((hint) => <Hint key={hint}>{hint}</Hint>)}
    </div>
  );
}

// Where this shop's (branch's) sale and debt messages go: its own group, the owner, or both. They
// live with the till settings in the cloud, so this card has its own save button. `revision` is
// the shop's saved settings revision: after the shop's group or switches are saved, the hints and
// the shared-group warning are read again.
export default function MessageTargetSettings({ revision }) {
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    salesApi.getPosSettings({ signal: controller.signal })
      .then((result) => { setSettings(result); setLoadError(''); })
      .catch((error) => { if (error.name !== 'AbortError') setLoadError(error.message || 'Xabar sozlamasini yuklab bo‘lmadi.'); });
    return () => controller.abort();
  }, [revision]);

  const canManage = Boolean(settings?.can_manage);
  const changed = Object.keys(draft).length > 0;
  const shared = settings ? sharedGroupNote(settings.telegram_group_shared_with) : '';

  const choose = (field, value) => setDraft((previous) => {
    const next = { ...previous, [field]: value };
    if (value === settings[field]) delete next[field];
    return next;
  });

  const save = async () => {
    setSaving(true);
    try {
      const result = await salesApi.updatePosSettings(draft);
      setSettings(result);
      setDraft({});
      toast.success('Xabarlar manzili saqlandi.');
    } catch (error) {
      const fieldError = KINDS.map((kind) => error.data?.[kind.field]?.[0]).find(Boolean);
      toast.error(fieldError || error.message || 'Sozlamani saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass-card" data-testid="message-target-settings" data-search-anchor="services-message-targets" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <MessageSquare size={20} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Savdo va nasiya xabarlari qayerga boradi
          </h3>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
            Bu do‘konning (filialning) o‘z xabarlari. Har bir filial o‘z guruhiga ega bo‘lishi mumkin: xabar shu do‘konning
            guruhiga, do‘kon egasining shaxsiy Telegramiga yoki ikkalasiga boradi.
          </div>
        </div>
      </div>

      {loadError ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--accent-rose)' }}>{loadError}</div>
      ) : !settings ? (
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Yuklanmoqda...</div>
      ) : (
        <>
          {shared && <Hint>{shared}</Hint>}
          {KINDS.map((kind) => (
            <TargetChoice
              key={kind.field}
              kind={kind}
              value={draft[kind.field] ?? settings[kind.field]}
              settings={settings}
              disabled={!canManage || saving}
              onChange={(value) => choose(kind.field, value)}
            />
          ))}

          {canManage ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!changed || saving}
                onClick={save}
                style={{ padding: '10px 24px', fontSize: 14, fontWeight: 700 }}
              >
                <Save size={16} />
                <span>{saving ? 'Saqlanmoqda...' : 'Xabarlar manzilini saqlash'}</span>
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
