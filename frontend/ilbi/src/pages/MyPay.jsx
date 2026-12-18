import { useEffect, useState } from 'react';
import { payrollApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import CustomSelect from '../components/common/CustomSelect';
import IlbiLoader from '../components/common/IlbiLoader';
import { EntriesTable } from '../components/payroll/PayrollModals';
import { balanceTone, balancesText, money } from '../components/payroll/payrollModel';
import { formatDate } from '../utils/displayFormat.js';

const muted = { color: 'var(--text-muted)' };

/** Mening oyligim: a staff member's own pay in the open shop, and nobody else's. */
export default function MyPay() {
  const { activeTenant } = useTenant();
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    payrollApi.mine(month ? { month } : {}, { signal: controller.signal })
      .then(body => { if (!controller.signal.aborted) { setData(body); setError(''); } })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [month, activeTenant?.id]);

  if (error) return <div className="glass-card" role="alert" style={{ padding: 24 }}>{error}</div>;
  if (!data) return <div className="glass-card" style={{ padding: 30, textAlign: 'center' }}><IlbiLoader size={44} inline /></div>;
  if (data.is_owner) {
    return <div className="glass-card" style={{ padding: 24 }}>Bu sahifa xodimlar uchun. Xodimlar oyligi “Xodimlar oyligi” bo‘limida.</div>;
  }
  const row = data.rows[0];
  const line = row?.line;
  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="my-pay">
      <div className="glass-card" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'grid', gap: 2 }}>
          <strong style={{ fontSize: 16 }}>{data.name}</strong>
          <small style={muted}>{activeTenant?.name} · {data.status === 'closed' ? 'oy yopilgan' : 'oy ochiq: hisob joriy holatda'}</small>
        </div>
        <div style={{ minWidth: 200 }}>
          <CustomSelect value={data.month} onChange={value => setMonth(String(value))} fullWidth aria-label="Oy"
            options={data.months.map(item => ({ value: item.month, label: item.month_name }))} />
        </div>
      </div>
      {!row && <div className="glass-card" style={{ padding: 20, ...muted }}>{data.month_name} uchun oylik yozuvi yo‘q.</div>}
      {row && (
        <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
          {[
            ['Hisoblandi', Number(row.accrued) + Number(row.bonuses) - Number(row.fines) + Number(row.corrections)],
            ['Berildi', row.paid],
            ['To‘lanadi', row.to_pay],
          ].map(([title, value]) => (
            <div key={title} style={{ display: 'grid', gap: 2 }}>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{title}</span>
              <strong style={{ fontSize: 19, color: title === 'To‘lanadi' ? balanceTone(value) : undefined }}>{money(value, row.currency)}</strong>
            </div>
          ))}
        </div>
      )}
      {line && (
        <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 6, fontSize: 13.5 }} data-testid="my-pay-line">
          <strong>Qanday hisoblandi</strong>
          {line.terms.map(part => <div key={`${part.id}-${part.from}`}>{formatDate(part.from)} – {formatDate(part.to)}: {part.text}</div>)}
          {Number(line.monthly_part) > 0 && <div>Belgilangan qism: {money(line.monthly_part, row.currency)} ({line.covered_days}/{line.calendar_days} kun)</div>}
          {Number(line.daily_part) > 0 && <div>Kunbay qism: {money(line.daily_part, row.currency)} ({line.worked_days} kun ishlagan)</div>}
          {Number(line.percent_part) > 0 && <div>Foiz qismi: {money(line.percent_part, row.currency)} ({money(line.percent_base_amount, row.currency)} dan)</div>}
          {Number(row.bonuses) > 0 && <div>Bonus: +{money(row.bonuses, row.currency)}</div>}
          {Number(row.fines) > 0 && <div>Jarima / ushlab qolish: −{money(row.fines, row.currency)}</div>}
          {Number(row.opening) !== 0 && <div>O‘tgan oydan: {money(row.opening, row.currency)}</div>}
        </div>
      )}
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 6 }}>
        <strong style={{ fontSize: 14 }}>Oylik shartlarim</strong>
        {!data.terms.length && <small style={muted}>Hali shart qo‘yilmagan.</small>}
        {data.terms.map(term => <div key={term.id} style={{ fontSize: 13 }}><b>{formatDate(term.starts_on)}</b> dan · {term.text}</div>)}
        <small style={muted}>Balans: {balancesText(data.balances)}. Bu yopilgan oylarning oyligi minus berilgan pul; ochiq oyning oyligi oy yopilganda qo‘shiladi.</small>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px 0', fontWeight: 700, fontSize: 14 }}>Yozuvlar</div>
        <EntriesTable entries={data.entries} />
      </div>
    </div>
  );
}
