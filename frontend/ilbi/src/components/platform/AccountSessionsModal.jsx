import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { platformApi } from '../../api/platform';
import Modal from '../common/Modal';
import IlbiLoader from '../common/IlbiLoader';
import SessionList from '../account/SessionList';
import './platform-admin.css';

/**
 * The administrator's view of one account's sign-ins, with "sign out everywhere":
 * for a lost phone or a password someone else learned. The account stays open.
 */
export default function AccountSessionsModal({ account, onClose, onEnded }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const accountId = account?.id;

  useEffect(() => {
    if (!accountId) return undefined;
    let cancelled = false;
    platformApi.accountSessions(accountId)
      .then(value => { if (!cancelled) { setData(value); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [accountId]);

  async function endAll(event) {
    event.preventDefault();
    setSaving(true); setError('');
    try {
      const value = await platformApi.endAccountSessions(accountId, { reason, admin_password: password });
      setData(value); setAsking(false); setReason(''); setPassword('');
      onEnded?.(value);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <Modal isOpen={Boolean(account)} title="Hisobning kirishlari" onClose={() => { if (!saving) onClose(); }}>
      <div className="admin-form" data-account-sessions>
        <div className="admin-note"><span><strong>{account?.name}</strong> · {account?.phone_number}<br />Hisob qaysi qurilmalarda tizimga kirgani. Telefon yo‘qolsa yoki parolni boshqa odam bilib qolgan bo‘lsa, hisobni barcha qurilmalarda tizimdan chiqaring: hisob bloklanmaydi, egasi parol va Telegram kodi bilan qayta kiradi.</span></div>
        {!data && !error && <IlbiLoader label="Kirishlar yuklanmoqda..." />}
        {data && <SessionList sessions={data.sessions} history={data.history} emptyText="Bu hisob hozir hech qayerda tizimga kirmagan." />}
        {error && <div role="alert" className="admin-error">{error}</div>}
        {data && !asking && (
          <div className="admin-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
            <button type="button" className="btn btn-primary" disabled={account?.self} title={account?.self ? 'O‘z kirishlaringiz Profil sahifasida boshqariladi' : undefined} onClick={() => setAsking(true)}><LogOut size={15} />Barcha qurilmalardan chiqarish</button>
          </div>
        )}
        {asking && (
          <form className="admin-form" onSubmit={endAll}>
            <label className="admin-field">Sababi<textarea className="input-field" data-api-field="reason" required minLength={5} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Masalan: telefoni yo‘qolgan, egasi so‘radi" /></label>
            <label className="admin-field">Administrator parolingiz<input className="input-field" data-api-field="admin_password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
            <div className="admin-actions">
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setAsking(false)}>Bekor qilish</button>
              <button className="btn btn-primary" disabled={saving}><LogOut size={15} />{saving ? 'Kutilmoqda...' : 'Tizimdan chiqarish'}</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
