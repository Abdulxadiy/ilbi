import { useState } from 'react';
import Modal from '../common/Modal';
import PriceInput from '../common/PriceInput';
import { salesApi } from '../../api/client';
import { ruleFormCheck } from '../../utils/bonus';

const label = { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 };
const fieldRow = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' };

const EMPTY = { name: '', percent: '', min_total: '', max_total: '', is_active: true };

function formFrom(row) {
  return {
    name: row.name || '',
    percent: row.percent == null ? '' : String(row.percent),
    min_total: row.min_total == null ? '' : String(row.min_total),
    max_total: row.max_total == null ? '' : String(row.max_total),
    is_active: row.is_active !== false,
  };
}

/**
 * Create or change a bonus tier (F-10): the receipt range it covers and the percent it
 * earns. `row` is the tier being changed (null for a new one); `onSaved(row)` gets what the
 * server saved. Leaving a sum empty means no bound on that side.
 */
export default function BonusRuleForm({ open, row, onClose, onSaved }) {
  const [form, setForm] = useState(() => (row ? formFrom(row) : { ...EMPTY }));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (field, value) => { setForm(current => ({ ...current, [field]: value })); setProblem(''); };

  const submit = async event => {
    event.preventDefault();
    const checked = ruleFormCheck(form);
    if (checked.error) { setProblem(checked.error); return; }
    setSaving(true);
    try {
      const saved = row
        ? await salesApi.updateBonusRule(row.id, checked.payload)
        : await salesApi.createBonusRule(checked.payload);
      onSaved(saved);
    } catch (error) {
      setProblem(error.data?.detail || error.message || 'Qoidani saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title={row ? 'Bonus qoidasini o‘zgartirish' : 'Yangi bonus qoidasi'} maxWidth={620}>
      <form onSubmit={submit} className="bonus-form" data-testid="bonus-rule-form">
        <div>
          <label style={label} htmlFor="bonus-name">Qoida nomi</label>
          <input id="bonus-name" className="input-field" value={form.name} maxLength={120} aria-label="Qoida nomi"
            placeholder="Masalan: Oddiy mijoz" onChange={event => set('name', event.target.value)} />
        </div>
        <div style={fieldRow}>
          <div>
            <label style={label} htmlFor="bonus-percent">Ball foizi</label>
            <input id="bonus-percent" className="input-field" inputMode="decimal" aria-label="Ball foizi"
              value={form.percent} placeholder="2" onChange={event => set('percent', event.target.value)} />
          </div>
          <div>
            <label style={label} htmlFor="bonus-min">Eng kam chek summasi</label>
            <PriceInput id="bonus-min" className="input-field" aria-label="Eng kam chek summasi" min={0}
              value={form.min_total} placeholder="Chegarasiz" onChange={event => set('min_total', event.target.value)} />
          </div>
          <div>
            <label style={label} htmlFor="bonus-max">Eng katta chek summasi</label>
            <PriceInput id="bonus-max" className="input-field" aria-label="Eng katta chek summasi" min={0}
              value={form.max_total} placeholder="Chegarasiz" onChange={event => set('max_total', event.target.value)} />
          </div>
        </div>
        <label className="bonus-check">
          <input type="checkbox" checked={form.is_active} onChange={event => set('is_active', event.target.checked)} />
          <span>Qoida amalda (kassada ball yig‘iladi)</span>
        </label>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Chek summasi oralig‘iga tushsa shu foiz ball yig‘iladi. Oraliqlar ustma-ust tushsa mijozga foydalisi
          qo‘llanadi. Summani bo‘sh qoldirsangiz, o‘sha tomondan chegara bo‘lmaydi.
        </p>
        {problem && <div role="alert" className="bonus-problem" data-testid="bonus-rule-problem">{problem}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={saving} data-testid="bonus-rule-save">
            {saving ? 'Saqlanmoqda…' : 'Saqlash'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
