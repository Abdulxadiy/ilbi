import { useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { platformApi } from '../../api/platform';
import Modal from '../common/Modal';
import IlbiLoader from '../common/IlbiLoader';
import { formatNumber } from '../../utils/displayFormat';
import './platform-admin.css';

/**
 * Deleting an account for good. The server decides how: an account with no trace in any
 * shop is removed completely; one that sold or counted stock leaves a locked, empty row
 * with its name, so the shop's receipts and reports stay right. A shop owner is refused
 * until the shop is deleted or handed to another owner.
 */
export default function AccountDeleteModal({ account, onClose, onDeleted }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const accountId = account?.id;

  useEffect(() => {
    if (!accountId) return undefined;
    let cancelled = false;
    platformApi.accountDeletePreview(accountId)
      .then(value => { if (!cancelled) { setPreview(value); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [accountId]);

  const matches = Boolean(preview) && confirm.trim() === preview.phone_number;
  const traces = preview ? Object.entries(preview.footprint || {}) : [];

  async function submit(event) {
    event.preventDefault();
    if (!preview?.can_delete || !matches) return;
    setSaving(true); setError('');
    try {
      const result = await platformApi.deleteAccount(accountId, { confirm_login: confirm.trim(), reason: reason.trim(), admin_password: password });
      setPassword('');
      onDeleted?.(result);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <Modal isOpen={Boolean(account)} title="Hisobni butunlay o‘chirish" maxWidth={600} onClose={() => { if (!saving) onClose(); }}>
      <div className="admin-form" data-account-delete>
        <div className="admin-note admin-warning"><AlertTriangle size={18} /><span><strong>{account?.name || account?.phone_number}</strong> · {account?.phone_number}<br />Login, telefon, email, Telegram ulanishi, rasm, parol, kirishlar va do‘konlardagi a’zoliklar o‘chadi; hisob qayta kira olmaydi. Buni qaytarib bo‘lmaydi. Hisob ma’lumotlarining arxiv nusxasi serverda 30 kun saqlanadi, amal audit jurnaliga yoziladi va admin Telegram guruhiga xabar boradi.</span></div>
        {!preview && !error && <IlbiLoader label="Hisob tekshirilmoqda..." />}
        {preview?.blocked && (
          <div role="alert" className="admin-error">
            {preview.blocked}
            {preview.owned_shops?.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{preview.owned_shops.map(shop => <li key={shop.id}>{shop.name} ({shop.is_active ? 'faol' : 'muzlatilgan'})</li>)}</ul>}
            {preview.owned_shops?.length > 0 && <div style={{ marginTop: 6 }}><Link className="admin-link" to="/tenants">Do‘konlar sahifasiga o‘tish →</Link></div>}
          </div>
        )}
        {preview?.can_delete && (
          <div className="admin-note">
            {preview.mode === 'full'
              ? <span>Bu hisob hech bir do‘kon hisobotida qatnashmagan: <b>to‘liq o‘chiriladi</b>.</span>
              : <span>Bu hisob do‘kon yozuvlarida bor ({traces.map(([label, count]) => `${label}: ${formatNumber(count)}`).join(', ')}). Cheklar va hisobotlar buzilmasligi uchun <b>faqat ismi bilan bo‘sh, qulflangan yozuv qoladi</b>; qolgan hammasi o‘chadi.</span>}
          </div>
        )}
        {preview?.can_delete && (
          <form className="admin-form" onSubmit={submit}>
            <label className="admin-field">Tasdiqlash uchun login raqamini aynan yozing: <span className="admin-muted">{preview.phone_number}</span>
              <input className="input-field" data-api-field="confirm_login" autoComplete="off" required value={confirm} onChange={event => setConfirm(event.target.value)} />
            </label>
            <label className="admin-field">Sababi<textarea className="input-field" data-api-field="reason" required minLength={5} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Masalan: egasi hisobni o‘chirishni yozma so‘radi" /></label>
            <label className="admin-field">Administrator parolingiz<input className="input-field" data-api-field="admin_password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
            {error && <div role="alert" className="admin-error">{error}</div>}
            <div className="admin-actions">
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>Bekor qilish</button>
              <button className="btn btn-danger" disabled={saving || !matches || reason.trim().length < 5 || !password}><Trash2 size={15} />{saving ? 'O‘chirilmoqda...' : 'Butunlay o‘chirish'}</button>
            </div>
          </form>
        )}
        {!preview?.can_delete && error && <div role="alert" className="admin-error">{error}</div>}
        {preview && !preview.can_delete && <div className="admin-actions"><button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button></div>}
      </div>
    </Modal>
  );
}
