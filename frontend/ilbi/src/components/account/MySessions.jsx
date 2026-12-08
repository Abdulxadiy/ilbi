import { useEffect, useState } from 'react';
import { LogOut, MonitorSmartphone, RefreshCw } from 'lucide-react';
import { authApi } from '../../api/client';
import { useConfirm } from '../../context/ConfirmContext';
import { useToast } from '../../context/ToastContext';
import IlbiLoader from '../common/IlbiLoader';
import SessionList from './SessionList';

/**
 * "Faol kirishlar" on the profile page: every device the account is signed in on,
 * with a way to sign any other one out. The desktop app has its own lock and list.
 */
export default function MySessions() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    authApi.sessions()
      .then(value => { if (!cancelled) { setData(value); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [reload]);

  const run = async (action, done) => {
    setBusy(true);
    try { setData(await action()); setError(''); toast.success(done); }
    catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  };
  const endOne = async (row) => {
    const agreed = await confirm({
      title: 'Qurilmani tizimdan chiqarish',
      message: `“${row.device}” qurilmasidagi kirish yopiladi. U yerda ishlash uchun qaytadan login, parol va Telegram kodi kerak bo‘ladi.`,
      confirmText: 'Chiqarish',
      type: 'warning',
    });
    if (agreed) await run(() => authApi.endSession(row.id), 'Qurilma tizimdan chiqarildi.');
  };
  const endOthers = async () => {
    const agreed = await confirm({
      title: 'Boshqa barcha qurilmalardan chiqish',
      message: 'Shu qurilmadan tashqari hamma joyda hisobingizdan chiqiladi. Parolingizni kimdir bilib qolgan deb o‘ylasangiz, undan keyin parolni ham almashtiring.',
      confirmText: 'Hammasidan chiqish',
      type: 'warning',
    });
    if (agreed) await run(() => authApi.endOtherSessions(), 'Boshqa qurilmalardagi kirishlar yopildi.');
  };

  const others = data ? data.sessions.filter(row => !row.current).length : 0;
  return (
    <section className="glass-card" data-my-sessions data-search-anchor="profile-sessions" style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderBottom: '1px solid var(--border-subtle)', paddingBottom: 12 }}>
        <MonitorSmartphone size={18} style={{ color: 'var(--primary)' }} aria-hidden="true" />
        <h4 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)', flex: 1 }}>Faol kirishlar</h4>
        <button type="button" className="btn btn-secondary" onClick={() => setReload(value => value + 1)} disabled={busy} aria-label="Ro‘yxatni yangilash"><RefreshCw size={15} />Yangilash</button>
      </div>
      <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.6 }}>
        Hisobingizga kirilgan barcha qurilmalar. Notanish qurilmani ko‘rsangiz, uni tizimdan chiqaring va parolingizni almashtiring.
        {data?.idle_minutes ? ` Brauzerda ${data.idle_minutes} daqiqa harakat bo‘lmasa yoki brauzer yopilsa, tizimdan o‘zi chiqiladi.` : ''}
      </p>
      {!data && !error && <IlbiLoader label="Kirishlar yuklanmoqda..." />}
      {error && <div role="alert" style={{ color: 'var(--accent-rose)', fontSize: 13 }}>{error}</div>}
      {data && <SessionList sessions={data.sessions} history={data.history} onEnd={endOne} busy={busy} />}
      {others > 0 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={endOthers} disabled={busy} data-end-others>
            <LogOut size={15} />Boshqa barcha qurilmalardan chiqish
          </button>
        </div>
      )}
    </section>
  );
}
