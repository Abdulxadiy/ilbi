import { useState } from 'react';
import { AtSign } from 'lucide-react';
import { platformApi } from '../../api/platform';
import Modal from '../common/Modal';
import './platform-admin.css';

/** The administrator gives an account a new sign-in name (login). */
export default function AccountUsernameModal({ account, onClose, onSaved }) {
  const [username, setUsername] = useState(account?.username || '');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setSaving(true); setError('');
    try {
      const value = await platformApi.changeUsername(account.id, {
        username: username.trim(), expected_username: account.username || '', reason: reason.trim(), admin_password: password,
      });
      setPassword('');
      onSaved?.(value);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <Modal isOpen={Boolean(account)} title="Foydalanuvchi nomini o‘zgartirish" onClose={() => { if (!saving) onClose(); }}>
      {account && <form className="admin-form" onSubmit={submit} data-username-form>
        <div className="admin-note"><AtSign size={18} /><span><strong>{account.name || account.phone_number}</strong> · hozirgi nom: <b>{account.username || '—'}</b><br />Hisob telefon raqami yoki yangi nom bilan kiradi. O‘zgargach, hisob barcha qurilmalarda tizimdan chiqadi va yangi nom bilan qayta kiradi. Nom boshqa hisobda bo‘lmasligi kerak (katta-kichik harf farq qilmaydi).</span></div>
        <label className="admin-field">Yangi foydalanuvchi nomi
          <input className="input-field" data-api-field="username" autoComplete="off" required minLength={3} maxLength={100} value={username} onChange={event => setUsername(event.target.value)} placeholder="masalan: ali.kassir" />
          <span className="admin-muted">Lotin harflari, raqamlar, nuqta, chiziqcha yoki pastki chiziq; kamida bitta harf.</span>
        </label>
        <label className="admin-field">Sababi<textarea className="input-field" data-api-field="reason" required minLength={5} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Masalan: egasi yozma so‘radi" /></label>
        <label className="admin-field">Administrator parolingiz<input className="input-field" data-api-field="admin_password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
        {error && <div role="alert" className="admin-error">{error}</div>}
        <div className="admin-actions">
          <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>Bekor qilish</button>
          <button className="btn btn-primary" disabled={saving || username.trim().length < 3 || username.trim() === (account.username || '') || reason.trim().length < 5 || !password}>{saving ? 'Saqlanmoqda...' : 'Nomni o‘zgartirish'}</button>
        </div>
      </form>}
    </Modal>
  );
}
