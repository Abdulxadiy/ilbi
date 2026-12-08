import React, { useEffect, useState } from 'react';
import { BellRing, Plus, Trash2, RotateCw } from 'lucide-react';
import CustomSelect from '../common/CustomSelect';
import CustomDatePicker from '../common/CustomDatePicker';
import RecoveryNotice, { RetryButton } from '../common/RecoveryNotice';
import Pagination from '../common/Pagination';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useTenant } from '../../context/TenantContext';
import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../hooks/useAuth';
import { useOwnerRights } from '../../hooks/useOwnerRights';
import { workspaceApi } from '../../api/workspace';
import { formatShortDateTime } from '../../utils/displayFormat';

export default function Reminders({ compact = false, initiallyCreating = false }) {
  const { reminders, refreshReminders } = useWorkspace();
  const { activeTenant } = useTenant();
  const { user } = useAuth();
  const { actsAsOwner: isOwner } = useOwnerRights();
  const toast = useToast();
  const confirm = useConfirm();
  const [creating, setCreating] = useState(initiallyCreating);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [members, setMembers] = useState([]);
  const [assigned, setAssigned] = useState(String(user?.id));
  const canAssignStaff = Boolean(isOwner || activeTenant?.is_owner || user?.role === 'owner' || user?.role === 'platform_admin' || members.length > 1);
  const [busy, setBusy] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [completed, setCompleted] = useState(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!creating) return;
    const controller = new AbortController();
    workspaceApi.members(controller.signal).then(setMembers).catch(error => {
      if (!controller.signal.aborted) toast.error(error.message);
    });
    return () => controller.abort();
  }, [creating, activeTenant?.id, toast]);
  useEffect(() => {
    if (!showCompleted && page === 1) return;
    const controller = new AbortController();
    workspaceApi.reminders(showCompleted ? 'true' : 'false', controller.signal, page).then(data => setCompleted({ ...data, page, status: showCompleted })).catch(error => {
      if (!controller.signal.aborted) toast.error(error.message);
    });
    return () => controller.abort();
  }, [showCompleted, page, revision, activeTenant?.id, toast]);
  async function save(event) {
    event.preventDefault();
    if (busy || !title.trim() || !due) return;
    setBusy(true);
    try {
      await workspaceApi.createReminder({ title: title.trim(), due_at: new Date(due).toISOString(), assigned_to_id: Number(assigned) });
      setCreating(false); setTitle(''); setDue(''); refreshReminders();
      toast.success('Eslatma saqlandi');
    } catch (error) { toast.error(error.message); }
    finally { setBusy(false); }
  }
  async function update(row, remove = false) {
    if (busy) return;
    if (remove && !await confirm({ title: 'Eslatmani o‘chirish', message: row.title, type: 'danger', confirmText: 'O‘chirish' })) return;
    setBusy(true);
    try {
      if (remove) await workspaceApi.deleteReminder(row.id);
      else await workspaceApi.updateReminder(row.id, { completed: !row.completed });
      refreshReminders();
      setRevision(value => value + 1);
    } catch (error) { toast.error(error.message); }
    finally { setBusy(false); }
  }
  const current = showCompleted || page > 1 ? (completed?.page === page && completed?.status === showCompleted ? completed : null) : reminders;
  const rows = current?.results || [];
  if (creating) {
    return (
      <section className={`workspace-card workspace-reminders ${compact ? 'compact' : ''}`} style={{ padding: '4px 0' }}>
        <div className="workspace-card-heading" style={{ paddingBottom: 12, marginBottom: 8, borderBottom: '1px solid var(--border-subtle)' }}>
          <h2><BellRing size={18} /> Yangi topshiriq / eslatma</h2>
          <button
            type="button"
            className="workspace-text-button"
            onClick={() => { if (!busy) setCreating(false); }}
            style={{ fontWeight: 600, color: 'var(--primary)' }}
          >
            ← Barcha eslatmalar
          </button>
        </div>
        <form onSubmit={save} className="workspace-form" style={{ padding: '0 4px' }}>
          <label>
            Topshiriq yoki vazifa mazmuni
            <input
              autoFocus
              value={title}
              onChange={event => setTitle(event.target.value)}
              maxLength={200}
              required
              placeholder="Masalan: Ombordagi tovarlarni tekshirish, nasiyani undirish..."
            />
          </label>
          <div style={{ position: 'relative' }}>
            <label id="reminders-bajarish-muddati-sana-va-label" style={{ display: 'block', marginBottom: 6 }}>Bajarish muddati (Sana va vaqt)</label>
            <CustomDatePicker aria-labelledby="reminders-bajarish-muddati-sana-va-label" includeTime fullWidth value={due} onChange={setDue} placeholder="Sana va vaqtni tanlang..." />
            <input
              type="datetime-local"
              value={due ? due.slice(0, 16) : ''}
              onChange={event => setDue(event.target.value)}
              style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 0, height: 0, margin: 0, padding: 0, border: 'none' }}
              tabIndex={-1}
              aria-hidden="true"
            />
          </div>
          {canAssignStaff && members.length > 0 && (
            <div>
              <label id="reminders-masul-xodim-topshiriq-biriktiriladigan-label" style={{ display: 'block', marginBottom: 6 }}>Mas’ul xodim (Topshiriq biriktiriladigan xodim)</label>
              <CustomSelect
                aria-labelledby="reminders-masul-xodim-topshiriq-biriktiriladigan-label"
                value={assigned}
                onChange={value => setAssigned(String(value))}
                options={members.map(member => ({
                  value: String(member.id),
                  label: `${member.name}${Number(member.id) === Number(user?.id) ? ' (O‘zim)' : ''}`,
                }))}
                placeholder="Mas’ul xodimni tanlang"
                fullWidth
              />
            </div>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy} style={{ minHeight: 42, fontWeight: 700 }}>
            {busy ? 'Saqlanmoqda…' : 'Eslatmani saqlash'}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className={`workspace-card workspace-reminders ${compact ? 'compact' : ''}`}>
      <div className="workspace-card-heading">
        <h2><BellRing size={18} /> Eslatmalar va topshiriqlar</h2>
        <button className="workspace-text-button" onClick={() => setCreating(true)} type="button">
          <Plus size={15} /> Topshiriq biriktirish
        </button>
      </div>
      {reminders?.error && (
        <RecoveryNotice title="Eslatmalar ochilmadi" actions={<RetryButton onClick={refreshReminders}>Qayta yuklash</RetryButton>}>
          {reminders.error}
        </RecoveryNotice>
      )}
      <div className="workspace-reminder-list">
        {rows.slice(0, compact ? 4 : 50).map(row => (
          <div className="workspace-reminder" key={row.id}>
            <input
              type="checkbox"
              checked={row.completed}
              disabled={busy}
              onChange={() => update(row)}
              aria-label={`${row.title} — bajarildi`}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>{row.title}</strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                <small style={{ color: 'var(--text-muted)' }}>
                  Mas’ul: <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{row.assigned_to_name || 'Xodim'}</span>
                </small>
              </div>
            </div>
            <time className={row.overdue ? 'overdue' : ''} dateTime={row.due_at}>
              {formatShortDateTime(row.due_at)}
            </time>
            {!compact && (
              <button
                type="button"
                className="workspace-icon-button"
                onClick={() => update(row, true)}
                disabled={busy}
                aria-label={`${row.title} — o‘chirish`}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
        {!rows.length && (
          <p className="workspace-empty">
            {!reminders && !showCompleted ? 'Yuklanmoqda…' : showCompleted ? 'Bajarilgan eslatmalar yo‘q.' : 'Hozircha eslatmalar yo‘q. Muhim ishni xodimga topshiring yoki vaqt bilan belgilang.'}
          </p>
        )}
      </div>
      {!compact && <Pagination currentPage={page} totalItems={current?.count || 0} pageSize={50} onPageChange={setPage} compact />}
      {!compact && (
        <button type="button" className="workspace-text-button" onClick={() => { setPage(1); setShowCompleted(value => !value); }}>
          <RotateCw size={14} />{showCompleted ? 'Faol eslatmalar' : 'Bajarilganlarni ko‘rish'}
        </button>
      )}
      {compact && reminders?.count > 4 && (
        <button type="button" className="workspace-text-button" onClick={() => window.dispatchEvent(new Event('workspace_open_reminders'))}>
          Barchasi ({reminders.count})
        </button>
      )}
    </section>
  );
}
