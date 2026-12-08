import { useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { tenantApi } from '../../api/client';
import Modal from '../common/Modal';
import IlbiLoader from '../common/IlbiLoader';
import { formatNumber } from '../../utils/displayFormat';
import './platform-admin.css';

const COUNT_LABELS = [
  ['sotuvlar', 'Sotuvlar'],
  ['tovarlar', 'Tovarlar'],
  ['mijozlar', 'Mijozlar'],
  ['xodimlar', 'Xodimlar'],
  ['ombor_hujjatlari', 'Ombor hujjatlari'],
  ['ombor_harakatlari', 'Ombor harakatlari'],
  ['smenalar', 'Smenalar'],
];

/**
 * Deleting a shop for good. The shop must be paused first; the administrator sees what goes,
 * types the shop's exact name, gives a reason and their own password. The server keeps an
 * archive of every row for 30 days, records it in the audit log and tells the admin chat.
 */
export default function TenantPurgeModal({ tenant, onClose, onDeleted }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const tenantId = tenant?.id;

  useEffect(() => {
    if (!tenantId) return undefined;
    let cancelled = false;
    tenantApi.getTenantPurgePreview(tenantId)
      .then(value => { if (!cancelled) { setPreview(value); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [tenantId]);

  const nameMatches = Boolean(preview) && confirmName.trim() === preview.name.trim();
  const blocked = preview ? Object.entries(preview.blocked_by || {}) : [];

  async function submit(event) {
    event.preventDefault();
    if (!preview?.can_delete || !nameMatches) return;
    setSaving(true); setError('');
    try {
      const result = await tenantApi.purgeTenant(tenantId, { admin_password: password, confirm_name: confirmName, reason: reason.trim() });
      setPassword('');
      onDeleted?.(result);
    } catch (err) {
      setError(err.message || 'Do‘konni o‘chirib bo‘lmadi.');
    } finally { setSaving(false); }
  }

  return (
    <Modal isOpen={Boolean(tenant)} title="Do‘konni butunlay o‘chirish" maxWidth={620} onClose={() => { if (!saving) onClose(); }}>
      <div className="admin-form" data-tenant-purge>
        <div className="admin-note admin-warning"><AlertTriangle size={18} /><span><strong>{tenant?.name}</strong> va uning barcha ma’lumotlari (savdolar, tovarlar, ombor, mijozlar, xodimlar ro‘yxati, sozlamalar) serverdan o‘chiriladi. Buni qaytarib bo‘lmaydi. Xavfsizlik uchun barcha yozuvlarning arxiv nusxasi serverda 30 kun saqlanadi, amal audit jurnaliga yoziladi va admin Telegram guruhiga xabar boradi.</span></div>
        {!preview && !error && <IlbiLoader label="Do‘kon ma’lumotlari sanalmoqda..." />}
        {preview && (
          <div className="admin-grid">
            {COUNT_LABELS.map(([key, label]) => (
              <div key={key} className="admin-note" style={{ display: 'grid', gap: 2 }}>
                <span className="admin-muted">{label}</span>
                <strong>{formatNumber(preview.counts?.[key] || 0)}</strong>
              </div>
            ))}
            <div className="admin-note" style={{ display: 'grid', gap: 2 }}>
              <span className="admin-muted">Jami yozuvlar</span>
              <strong>{formatNumber(preview.rows_total || 0)}</strong>
            </div>
          </div>
        )}
        {preview?.is_active && <div role="alert" className="admin-error">Avval do‘konni muzlating. Faol do‘konni o‘chirib bo‘lmaydi: egasi va xodimlari ogohlantirilgan bo‘lishi kerak.</div>}
        {blocked.length > 0 && (
          <div role="alert" className="admin-error">
            Boshqa do‘konlarning yozuvlari shu do‘konga bog‘langan, shuning uchun o‘chirib bo‘lmaydi:
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{blocked.map(([label, count]) => <li key={label}>{label}: {formatNumber(count)}</li>)}</ul>
            Avval bu bog‘lanishlarni (masalan, B2B o‘tkazmalarni) yakunlang.
          </div>
        )}
        {preview?.can_delete && (
          <form className="admin-form" onSubmit={submit}>
            <label className="admin-field">Tasdiqlash uchun do‘kon nomini aynan yozing: <span className="admin-muted">{preview.name}</span>
              <input className="input-field" data-api-field="confirm_name" autoComplete="off" required value={confirmName} onChange={event => setConfirmName(event.target.value)} />
            </label>
            <label className="admin-field">Sababi
              <textarea className="input-field" data-api-field="reason" required minLength={5} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Masalan: egasi yozma ravishda so‘radi, shartnoma tugadi" />
            </label>
            <label className="admin-field">Administrator parolingiz
              <input className="input-field" data-api-field="admin_password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
            </label>
            {error && <div role="alert" className="admin-error">{error}</div>}
            <div className="admin-actions">
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>Bekor qilish</button>
              <button className="btn btn-danger" disabled={saving || !nameMatches || reason.trim().length < 5 || !password}>
                <Trash2 size={15} />{saving ? 'O‘chirilmoqda...' : 'Butunlay o‘chirish'}
              </button>
            </div>
          </form>
        )}
        {!preview?.can_delete && error && <div role="alert" className="admin-error">{error}</div>}
        {preview && !preview.can_delete && <div className="admin-actions"><button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button></div>}
      </div>
    </Modal>
  );
}
