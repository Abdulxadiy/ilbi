import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Gift, Plus } from 'lucide-react';
import { salesApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { useToast } from '../context/ToastContext';
import { useConfirm } from '../context/ConfirmContext';
import { usePermission } from '../components/inventory/documents/usePermission';
import BonusRuleForm from '../components/bonus/BonusRuleForm';
import BonusReportView from '../components/bonus/BonusReportView';
import { formatNumber } from '../utils/displayFormat';
import '../components/bonus/Bonus.css';

const TABS = [
  { key: 'rules', slug: '', label: 'Qoidalar' },
  { key: 'report', slug: 'hisobot', label: 'Mijozlar hisoboti' },
];

/**
 * Bonus points (F-10): the shop's tiers (a receipt between two sums earns a percent) and
 * every customer's card. Both need "Bonus qoidalarini boshqarish"; the Excel file is the
 * owner's. Points are spent at the till with "Bonus ball bilan to‘lash", which is a
 * permission of its own, apart from discounts.
 */
export default function Bonus() {
  const can = usePermission();
  const toast = useToast();
  const confirm = useConfirm();
  const { activeTenant } = useTenant();
  const tenantId = activeTenant?.id ?? null;
  const allowed = can('sales.manage_bonus');
  const [searchParams, setSearchParams] = useSearchParams();
  const asked = searchParams.get('bolim');
  const tab = TABS.find(item => item.slug && item.slug === asked) || TABS[0];
  const [state, setState] = useState({ key: null, rules: [], maxPercent: '100.00', error: null });
  const [reloads, setReloads] = useState(0);
  const [editing, setEditing] = useState(null);
  const [capDraft, setCapDraft] = useState(null);
  const key = `${tenantId}|${reloads}`;
  const loading = state.key !== key;
  const reload = () => setReloads(count => count + 1);

  useEffect(() => {
    if (!allowed) return undefined;
    const controller = new AbortController();
    salesApi.getBonusRules({ signal: controller.signal })
      .then(answer => {
        if (controller.signal.aborted) return;
        setState({
          key,
          rules: Array.isArray(answer?.rules) ? answer.rules : [],
          maxPercent: String(answer?.max_spend_percent ?? '100.00'),
          error: null,
        });
      })
      .catch(error => { if (!controller.signal.aborted) setState({ key, rules: [], maxPercent: '100.00', error }); });
    return () => controller.abort();
  }, [allowed, key]);

  const toggle = useCallback(async row => {
    try {
      await salesApi.updateBonusRule(row.id, { is_active: !row.is_active });
      toast.success(row.is_active ? `«${row.name}» to‘xtatildi` : `«${row.name}» yoqildi`);
      reload();
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Qoidani o‘zgartirib bo‘lmadi.');
    }
  }, [toast]);

  const remove = useCallback(async row => {
    const sure = await confirm({
      title: 'Bonus qoidasini o‘chirish',
      message: `«${row.name}» butunlay o‘chiriladi. Bu amal audit jurnaliga yoziladi.`,
      confirmText: 'Ha, o‘chirish',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
    if (!sure) return;
    try {
      await salesApi.deleteBonusRule(row.id);
      toast.success(`«${row.name}» o‘chirildi`);
      reload();
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Qoidani o‘chirib bo‘lmadi.');
    }
  }, [confirm, toast]);

  const saveCap = useCallback(async value => {
    try {
      const answer = await salesApi.updateBonusSettings({ bonus_max_spend_percent: String(value) });
      toast.success('Saqlandi');
      setCapDraft(null);
      setState(current => ({ ...current, maxPercent: String(answer?.max_spend_percent ?? value) }));
    } catch (error) {
      toast.error(error.data?.detail || error.message || 'Sozlamani saqlab bo‘lmadi.');
    }
  }, [toast]);

  const show = key2 => setSearchParams(previous => {
    const query = new URLSearchParams(previous);
    const slug = TABS.find(item => item.key === key2)?.slug;
    if (slug) query.set('bolim', slug); else query.delete('bolim');
    return query;
  }, { replace: true });

  if (!allowed) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Bonus qoidalari va mijozlar hisobotini ko‘rish uchun “Bonus qoidalarini boshqarish” ruxsati kerak.
        Do‘kon egasidan so‘rang. Kassada ball bilan to‘lash alohida ruxsat bilan ishlaydi.
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="bonus-page">
      <div className="glass-card bonus-toolbar">
        <div role="tablist" aria-label="Bonus bo‘limi" className="bonus-tabs">
          {TABS.map(item => (
            <button key={item.key} type="button" role="tab" aria-selected={tab.key === item.key}
              className={tab.key === item.key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 14px' }}
              onClick={() => show(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
        {tab.key === 'rules' && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing({ row: null })}>
            <Plus size={16} /> Yangi qoida
          </button>
        )}
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13, flexBasis: '100%' }}>
          Mijoz chekdan ball yig‘adi va keyingi chekni shu ballar bilan to‘lashi mumkin. Ball faqat pulga to‘langan
          qismdan hisoblanadi: ball bilan to‘langan qism yangi ball keltirmaydi. Qaytarilgan chekdan ball ham qaytadi.
        </p>
      </div>

      {state.error && <div className="glass-card" role="alert" style={{ padding: 16 }}>{state.error.message}</div>}

      {tab.key === 'rules' ? (
        <>
          <div className="glass-card bonus-cap" style={{ padding: 14 }}>
            <label htmlFor="bonus-cap" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Chekning ko‘pi bilan qancha qismi ball bilan to‘lanadi
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
              <input
                id="bonus-cap"
                className="input-field"
                data-testid="bonus-cap-input"
                inputMode="decimal"
                style={{ maxWidth: 110 }}
                value={capDraft ?? state.maxPercent}
                onChange={event => setCapDraft(event.target.value)}
              />
              <span style={{ fontWeight: 700 }}>%</span>
              {capDraft != null && capDraft !== state.maxPercent && (
                <button type="button" className="btn btn-primary" data-testid="bonus-cap-save" onClick={() => saveCap(capDraft)}>
                  Saqlash
                </button>
              )}
            </div>
          </div>

          <div className="bonus-list" aria-busy={loading} style={{ opacity: loading ? 0.6 : 1 }}>
            {!loading && !state.error && state.rules.length === 0 && (
              <div className="glass-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                Hali bonus qoidasi yo‘q. “Yangi qoida” bilan birinchisini qo‘shing: masalan 50 000 so‘mdan yuqori
                cheklarga 2%.
              </div>
            )}
            {state.rules.map(row => (
              <article key={row.id} className="glass-card bonus-card" data-testid={`bonus-rule-${row.id}`}>
                <div className="bonus-card-head">
                  <span className="bonus-icon" aria-hidden="true"><Gift size={18} /></span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h3>{row.name}</h3>
                    <p>{row.text}</p>
                  </div>
                  <span
                    className="bonus-status"
                    style={{
                      color: row.is_active ? 'var(--accent-emerald)' : 'var(--text-muted)',
                      borderColor: row.is_active ? 'var(--accent-emerald)' : 'var(--border-subtle)',
                    }}
                  >
                    {row.is_active ? 'Amalda' : 'To‘xtatilgan'}
                  </span>
                </div>
                <dl className="bonus-facts">
                  <div><dt>Foiz</dt><dd>{row.percent}%</dd></div>
                  <div>
                    <dt>Yig‘ilgan ball</dt>
                    <dd data-testid={`bonus-rule-earned-${row.id}`}>{formatNumber(Number(row.earned) || 0)} so‘m</dd>
                  </div>
                  <div><dt>Mijozlar</dt><dd>{row.customers}</dd></div>
                </dl>
                <div className="bonus-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setEditing({ row })}>Tahrirlash</button>
                  <button type="button" className="btn btn-secondary" onClick={() => toggle(row)}>
                    {row.is_active ? 'To‘xtatish' : 'Yoqish'}
                  </button>
                  {Number(row.earned) === 0 && (
                    <button type="button" className="btn btn-secondary" style={{ color: 'var(--accent-rose)' }} onClick={() => remove(row)}>
                      O‘chirish
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      ) : (
        <BonusReportView />
      )}

      {editing && (
        <BonusRuleForm
          key={editing.row?.id ?? 'new'}
          open
          row={editing.row}
          onClose={() => setEditing(null)}
          onSaved={saved => {
            setEditing(null);
            toast.success(editing.row ? `«${saved.name}» saqlandi` : `«${saved.name}» qo‘shildi`);
            reload();
          }}
        />
      )}
    </div>
  );
}
