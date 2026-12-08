import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { tenantApi } from '../../api/client';
import IlbiLoader from '../common/IlbiLoader';
import { formatDate, formatNumber } from '../../utils/displayFormat';
import './platform-admin.css';

/** The latest shops deleted for good: who, when, why, and until when the archive is kept. */
export default function DeletedTenantsPanel({ reloadKey = 0 }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    tenantApi.getDeletedTenants()
      .then(value => { if (!cancelled) { setRows(value.results || []); setError(''); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [open, reloadKey]);

  return (
    <details className="glass-card admin-card" data-deleted-tenants data-search-anchor="tenants-deleted" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="admin-heading" style={{ cursor: 'pointer' }}>
        <span className="admin-icon"><Archive size={20} /></span>
        <div><h3>O‘chirilgan do‘konlar</h3><div className="admin-muted">Butunlay o‘chirilgan do‘konlar. Arxiv nusxasi serverda 30 kun saqlanadi.</div></div>
      </summary>
      <div style={{ marginTop: 16 }}>
        {open && !rows && !error && <IlbiLoader label="Yuklanmoqda..." />}
        {error && <div role="alert" className="admin-error">{error}</div>}
        {rows && rows.length === 0 && <div className="admin-muted">Hali birorta do‘kon o‘chirilmagan.</div>}
        {rows && rows.length > 0 && (
          <div className="admin-table-wrap">
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--text-muted)', fontSize: 12 }}>
                <th style={{ padding: '10px 12px' }}>Do‘kon</th><th style={{ padding: '10px 12px' }}>Egasi</th><th style={{ padding: '10px 12px' }}>Sana</th>
                <th style={{ padding: '10px 12px' }}>Kim o‘chirdi</th><th style={{ padding: '10px 12px' }}>Sababi</th><th style={{ padding: '10px 12px' }}>Arxiv</th>
              </tr></thead>
              <tbody>{rows.map(row => (
                <tr key={row.id} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '10px 12px' }}><strong>{row.name}</strong><div className="admin-muted">{row.public_code} · {formatNumber(row.rows)} ta yozuv</div></td>
                  <td style={{ padding: '10px 12px' }}>{row.owner || '—'}</td>
                  <td style={{ padding: '10px 12px' }}>{formatDate(row.deleted_at)}</td>
                  <td style={{ padding: '10px 12px' }}>{row.by || '—'}</td>
                  <td style={{ padding: '10px 12px', maxWidth: 260, overflowWrap: 'anywhere' }}>{row.reason}</td>
                  <td style={{ padding: '10px 12px' }}>{formatDate(row.archive_kept_until)} gacha</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}
