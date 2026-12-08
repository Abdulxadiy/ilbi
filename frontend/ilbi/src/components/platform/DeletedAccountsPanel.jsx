import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { platformApi } from '../../api/platform';
import IlbiLoader from '../common/IlbiLoader';
import { formatDate } from '../../utils/displayFormat';
import './platform-admin.css';

/** The latest accounts deleted for good: who, when, why, how, and until when the archive is kept. */
export default function DeletedAccountsPanel({ reloadKey = 0 }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    platformApi.deletedAccounts()
      .then(value => { if (!cancelled) { setRows(value.results || []); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [open, reloadKey]);

  return (
    <details className="glass-card admin-card" data-deleted-accounts data-search-anchor="deleted-accounts" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="admin-heading" style={{ cursor: 'pointer' }}>
        <span className="admin-icon"><Archive size={20} /></span>
        <div><h3>O‘chirilgan hisoblar</h3><div className="admin-muted">Butunlay o‘chirilgan hisoblar. Arxiv nusxasi serverda 30 kun saqlanadi.</div></div>
      </summary>
      <div style={{ marginTop: 16 }}>
        {open && !rows && !error && <IlbiLoader label="Yuklanmoqda..." />}
        {error && <div role="alert" className="admin-error">{error}</div>}
        {rows && rows.length === 0 && <div className="admin-muted">Hali birorta hisob o‘chirilmagan.</div>}
        {rows && rows.length > 0 && (
          <div className="admin-table-wrap">
            <table className="admin-table"><thead><tr><th>Hisob</th><th>Sana</th><th>Kim o‘chirdi</th><th>Sababi</th><th>Qanday</th><th>Arxiv</th></tr></thead>
              <tbody>{rows.map(row => (
                <tr key={row.id}>
                  <td><strong>{row.name}</strong><div className="admin-muted">{row.phone_number}</div></td>
                  <td>{formatDate(row.deleted_at)}</td>
                  <td>{row.by || '—'}</td>
                  <td style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{row.reason}</td>
                  <td>{row.mode === 'full' ? 'To‘liq' : 'Ismi bilan bo‘sh yozuv qoldi'}</td>
                  <td>{formatDate(row.archive_kept_until)} gacha</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}
