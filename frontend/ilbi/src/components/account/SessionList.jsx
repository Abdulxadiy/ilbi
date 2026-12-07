import { Globe, LogOut, Monitor, Smartphone } from 'lucide-react';
import { formatDateTime } from '../../utils/displayFormat';
import './sessions.css';

const ICONS = { web: Globe, app: Smartphone, desktop: Monitor };

function Row({ row, ended, onEnd, busy }) {
  const Icon = ICONS[row.client] || Globe;
  return (
    <li className={`session-row${row.current ? ' is-current' : ''}${ended ? ' is-ended' : ''}`} data-session={row.id}>
      <span className="session-icon" aria-hidden="true"><Icon size={18} /></span>
      <div className="session-body">
        <div className="session-title">
          <span>{row.device}</span>
          {row.current && <span className="session-badge">Shu qurilma</span>}
        </div>
        <div className="session-meta">
          {row.client_label}{row.ip_address ? ` · IP ${row.ip_address}` : ''} · kirilgan: {formatDateTime(row.created_at)}
        </div>
        <div className="session-meta">
          {ended
            ? `${row.end_reason || 'Yopilgan'}: ${formatDateTime(row.ended_at)}`
            : `Oxirgi faollik: ${formatDateTime(row.last_seen_at)}`}
        </div>
      </div>
      {!ended && !row.current && onEnd && (
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onEnd(row)} aria-label={`${row.device}: tizimdan chiqarish`}>
          <LogOut size={15} />Chiqarish
        </button>
      )}
    </li>
  );
}

/** Where an account is signed in now, and the sign-ins that ended lately. */
export default function SessionList({ sessions = [], history = [], onEnd = null, busy = false, emptyText = 'Hozir hech qayerda tizimga kirilmagan.' }) {
  return (
    <>
      {sessions.length
        ? <ul className="session-list" aria-label="Faol kirishlar">{sessions.map(row => <Row key={row.id} row={row} onEnd={onEnd} busy={busy} />)}</ul>
        : <div className="session-empty">{emptyText}</div>}
      {history.length > 0 && (
        <details className="session-history">
          <summary>Yopilgan kirishlar (oxirgi 30 kun): {history.length} ta</summary>
          <ul className="session-list" aria-label="Yopilgan kirishlar">{history.map(row => <Row key={row.id} row={row} ended />)}</ul>
        </details>
      )}
    </>
  );
}
