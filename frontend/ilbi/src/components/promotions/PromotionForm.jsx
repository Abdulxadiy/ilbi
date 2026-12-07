import { useMemo, useState } from 'react';
import { Gift, Percent, X } from 'lucide-react';
import Modal from '../common/Modal';
import CustomSelect from '../common/CustomSelect';
import VariantSearchBox from '../inventory/documents/VariantSearchBox';
import { salesApi } from '../../api/client';
import {
  EMPTY_FORM, MAX_PRODUCTS, PROMOTION_KINDS, PROMOTION_SCOPES, describeForm, formFromPromotion, formPayload, formProblem,
  pickedVariant,
} from '../../utils/promotionForm';

const label = { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 };
const fieldRow = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' };

function Choice({ name, value, options, onChange }) {
  return (
    <div role="radiogroup" aria-label={name} className="promotion-choice">
      {options.map(option => (
        <button key={option.key} type="button" role="radio" aria-checked={value === option.key}
          className={value === option.key ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => onChange(option.key)}
          title={option.hint || option.label}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function PickedProduct({ value, what, onClear, onPick }) {
  if (value) {
    return (
      <div className="promotion-picked">
        <strong>{value.label}</strong>
        <button type="button" className="btn btn-secondary" onClick={onClear} aria-label={`${what}: boshqasini tanlash`}>
          O‘zgartirish
        </button>
      </div>
    );
  }
  return <VariantSearchBox onPick={variant => onPick(pickedVariant(variant))} />;
}

/**
 * Create or change a promotion. `row` is the promotion being changed (null for a new one);
 * `onSaved(row)` gets what the server saved.
 */
export default function PromotionForm({ open, row, categoryChoices, onClose, onSaved }) {
  const [form, setForm] = useState(() => (row ? formFromPromotion(row) : { ...EMPTY_FORM }));
  const [saving, setSaving] = useState(false);
  const [serverProblem, setServerProblem] = useState('');
  const set = (field, value) => { setForm(current => ({ ...current, [field]: value })); setServerProblem(''); };
  const problem = formProblem(form);
  const categoryName = useMemo(
    () => categoryChoices.find(option => String(option.value) === String(form.category))?.label?.replace(/^[\s└—–-]+/, '') || '',
    [categoryChoices, form.category],
  );

  const submit = async event => {
    event.preventDefault();
    if (problem) { setServerProblem(problem); return; }
    setSaving(true);
    try {
      const saved = row
        ? await salesApi.updatePromotion(row.id, formPayload(form))
        : await salesApi.createPromotion(formPayload(form));
      onSaved(saved);
    } catch (error) {
      setServerProblem(error.data?.detail || error.message || 'Aksiyani saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  const addProduct = variant => {
    const picked = pickedVariant(variant);
    if (form.variants.some(item => item.id === picked.id)) return;
    set('variants', [...form.variants, picked].slice(0, MAX_PRODUCTS));
  };

  return (
    <Modal isOpen={open} onClose={onClose} title={row ? 'Aksiyani o‘zgartirish' : 'Yangi aksiya'} maxWidth={720}>
      <form onSubmit={submit} className="promotion-form" data-testid="promotion-form">
        <div>
          <label style={label} htmlFor="promotion-name">Aksiya nomi</label>
          <input id="promotion-name" className="input-field" value={form.name} maxLength={120} aria-label="Aksiya nomi"
            placeholder="Masalan: Bayram haftaligi" onChange={event => set('name', event.target.value)} />
        </div>

        <div>
          <span style={label}>Aksiya turi</span>
          <Choice name="Aksiya turi" value={form.kind} options={PROMOTION_KINDS} onChange={value => set('kind', value)} />
        </div>

        {form.kind === 'gift' ? (
          <div className="promotion-section">
            <div style={fieldRow}>
              <div>
                <span style={label}>Olinadigan tovar</span>
                <PickedProduct value={form.buy} what="Olinadigan tovar" onClear={() => set('buy', null)} onPick={value => set('buy', value)} />
              </div>
              <div>
                <label style={label} htmlFor="promotion-buy-quantity">Nechta olinsa</label>
                <input id="promotion-buy-quantity" className="input-field" inputMode="numeric" aria-label="Olinadigan soni"
                  value={form.buy_quantity} onChange={event => set('buy_quantity', event.target.value)} />
              </div>
            </div>
            <label className="promotion-check">
              <input type="checkbox" checked={form.gift_same} onChange={event => set('gift_same', event.target.checked)} />
              <span>Sovg‘a — xuddi shu tovar (masalan, 2 + 1)</span>
            </label>
            <div style={fieldRow}>
              {!form.gift_same && (
                <div>
                  <span style={label}>Sovg‘a tovar</span>
                  <PickedProduct value={form.gift} what="Sovg‘a tovar" onClear={() => set('gift', null)} onPick={value => set('gift', value)} />
                </div>
              )}
              <div>
                <label style={label} htmlFor="promotion-gift-quantity">Nechta sovg‘a</label>
                <input id="promotion-gift-quantity" className="input-field" inputMode="numeric" aria-label="Sovg‘a soni"
                  value={form.gift_quantity} onChange={event => set('gift_quantity', event.target.value)} />
              </div>
              <div>
                <label style={label} htmlFor="promotion-times">Bir chekda ko‘pi bilan (marta)</label>
                <input id="promotion-times" className="input-field" inputMode="numeric" aria-label="Bir chekda necha marta"
                  placeholder="Cheksiz" value={form.times_per_receipt} onChange={event => set('times_per_receipt', event.target.value)} />
              </div>
            </div>
          </div>
        ) : (
          <div className="promotion-section">
            <div style={fieldRow}>
              <div>
                <label style={label} htmlFor="promotion-percent">Chegirma foizi</label>
                <input id="promotion-percent" className="input-field" inputMode="decimal" aria-label="Chegirma foizi"
                  placeholder="Masalan: 10" value={form.percent} onChange={event => set('percent', event.target.value)} />
              </div>
              <div>
                <label style={label} htmlFor="promotion-min-total">Eng kam chek summasi (so‘m)</label>
                <input id="promotion-min-total" className="input-field" inputMode="decimal" aria-label="Eng kam chek summasi"
                  placeholder="Ixtiyoriy" value={form.min_total} onChange={event => set('min_total', event.target.value)} />
              </div>
            </div>
            <div>
              <span style={label}>Qaysi tovarlarga</span>
              <Choice name="Qaysi tovarlarga" value={form.scope} options={PROMOTION_SCOPES} onChange={value => set('scope', value)} />
            </div>
            {form.scope === 'category' && (
              <div>
                <span style={label}>Kategoriya (ichki kategoriyalari bilan)</span>
                <CustomSelect value={form.category} onChange={value => set('category', value)} options={categoryChoices}
                  placeholder="Kategoriyani tanlang" searchable aria-label="Kategoriya" />
              </div>
            )}
            {form.scope === 'products' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <VariantSearchBox onPick={addProduct} />
                {form.variants.length > 0 ? (
                  <ul className="promotion-products" aria-label="Aksiyadagi tovarlar">
                    {form.variants.map(item => (
                      <li key={item.id}>
                        <span>{item.label}</span>
                        <button type="button" aria-label={`${item.label}: aksiyadan olib tashlash`}
                          onClick={() => set('variants', form.variants.filter(other => other.id !== item.id))}>
                          <X size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <small style={{ color: 'var(--text-muted)' }}>Tovarni nomi, kodi yoki shtrix-kodi bilan qidirib qo‘shing.</small>
                )}
              </div>
            )}
          </div>
        )}

        <div style={fieldRow}>
          <div>
            <label style={label} htmlFor="promotion-starts">Boshlanish sanasi</label>
            <input id="promotion-starts" className="input-field" type="date" aria-label="Boshlanish sanasi" value={form.starts_on}
              onChange={event => set('starts_on', event.target.value)} />
          </div>
          <div>
            <label style={label} htmlFor="promotion-ends">Tugash sanasi</label>
            <input id="promotion-ends" className="input-field" type="date" aria-label="Tugash sanasi" value={form.ends_on}
              onChange={event => set('ends_on', event.target.value)} />
          </div>
        </div>
        <label className="promotion-check">
          <input type="checkbox" checked={form.is_active} onChange={event => set('is_active', event.target.checked)} />
          <span>Yoqilgan (o‘chirilsa, aksiya kassada qo‘llanmaydi)</span>
        </label>

        <div className="promotion-preview" data-testid="promotion-preview">
          {form.kind === 'gift' ? <Gift size={16} /> : <Percent size={16} />}
          <span>{describeForm(form, categoryName)}</span>
        </div>
        {serverProblem && <div role="alert" className="promotion-problem">{serverProblem}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saqlanmoqda…' : 'Saqlash'}</button>
        </div>
      </form>
    </Modal>
  );
}
