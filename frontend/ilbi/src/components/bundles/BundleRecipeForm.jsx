import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import Modal from '../common/Modal';
import VariantSearchBox from '../inventory/documents/VariantSearchBox';
import { bundlesApi, inventoryApi } from '../../api/client';
import { formatMoney, formatNumber } from '../../utils/displayFormat';
import { buildableFromLines, formFrom, formLineFromVariant, quantityInput, recipeCost, recipeFormCheck } from '../../utils/bundles';

const label = { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 };

/**
 * The recipe of a bundle (F-12): which goods go into one of it, and how much of each.
 *
 * `row` is the bundle being changed; for a new one `variant` is the product it is the recipe
 * of (picked on the page before this opens). `onSaved(row)` gets what the server saved.
 * Changing what goes in bumps the recipe's revision, so a draft written against the old one
 * has to be looked at again before it can be completed — the note at the bottom says so.
 */
export default function BundleRecipeForm({ open, row, variant, showCost = false, onClose, onSaved }) {
  const [form, setForm] = useState(() => formFrom(row));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const bundleId = row?.variant ?? variant?.id ?? null;
  const bundleName = row?.name || `${variant?.product_name || ''}${variant?.name && variant.name !== 'Standart' ? ` (${variant.name})` : ''}`;
  const currency = row?.currency || variant?.currency || 'UZS';

  const set = (field, value) => { setForm(current => ({ ...current, [field]: value })); setProblem(''); };
  const setLine = (key, value) => set('lines', form.lines.map(line => (line.key === key ? { ...line, quantity: value } : line)));
  const removeLine = key => set('lines', form.lines.filter(line => line.key !== key));

  const pick = picked => {
    setProblem('');
    if (form.lines.some(line => line.variantId === picked.id)) return;
    const line = formLineFromVariant(picked);
    setForm(current => ({ ...current, lines: [...current.lines, line] }));
    if (!showCost) return;
    // The search result carries no purchase price; the stock card has the last one, which is
    // what tells the person whether the bundle's own price makes sense.
    inventoryApi.getStockDetail(picked.id)
      .then(stock => setForm(current => ({
        ...current,
        lines: current.lines.map(item => (item.key === line.key
          ? { ...item, cost: stock?.last_cost_price ?? item.cost, stock: stock?.quantity ?? item.stock }
          : item)),
      })))
      .catch(() => {});
  };

  const submit = async event => {
    event.preventDefault();
    const checked = recipeFormCheck(form, { bundleId });
    if (checked.error) { setProblem(checked.error); return; }
    setSaving(true);
    try {
      const saved = row
        ? await bundlesApi.update(row.id, checked.payload)
        : await bundlesApi.create({ ...checked.payload, variant_id: bundleId });
      onSaved(saved);
    } catch (error) {
      setProblem(error.data?.detail || error.message || 'Tarkibni saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  const cost = showCost ? recipeCost(form.lines) : null;
  const buildable = buildableFromLines(form.lines);

  return (
    <Modal isOpen={open} onClose={onClose} title={row ? `«${bundleName}» tarkibi` : `«${bundleName}» uchun tarkib`} maxWidth={760}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }} data-testid="bundle-recipe-form">
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
          Bitta to‘plamga nima kirishini yozing. To‘plam yig‘ilganda shu tovarlar ombordan chiqadi va
          qiymati to‘plamga o‘tadi; ajratilganda esa qaytadi. To‘plam ichiga boshqa to‘plam qo‘shilmaydi.
        </p>

        <div>
          <span style={label}>Tarkibga tovar qo‘shish</span>
          <VariantSearchBox onPick={pick} />
        </div>

        <div className="table-responsive">
          <table className="data-table" data-testid="bundle-form-lines">
            <thead>
              <tr>
                <th>Tovar</th>
                <th>Bitta to‘plamga</th>
                <th>Omborda</th>
                {showCost && <th>Asl narx</th>}
                <th aria-label="Amallar" />
              </tr>
            </thead>
            <tbody>
              {!form.lines.length && (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 22, color: 'var(--text-muted)' }}>
                  Hali tovar qo‘shilmadi.
                </td></tr>
              )}
              {form.lines.map(line => (
                <tr key={line.key}>
                  <td style={{ minWidth: 180 }}>
                    <strong>{line.name}</strong>
                    {line.sku && <div><small style={{ color: 'var(--text-muted)' }}>SKU {line.sku}</small></div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <input className="input-field" inputMode="decimal" style={{ width: 92, padding: '6px 8px' }}
                      value={line.quantity} aria-label={`${line.name}: bitta to‘plamga miqdor`}
                      onChange={event => setLine(line.key, quantityInput(event.target.value))} />
                    {' '}<small>{line.unit}</small>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {line.stock == null ? '—' : `${formatNumber(line.stock, 3)} ${line.unit}`}
                  </td>
                  {showCost && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {line.cost == null ? '—' : formatMoney(Number(line.cost), currency)}
                    </td>
                  )}
                  <td>
                    <button type="button" className="table-action-btn" title="Qatorni o‘chirish"
                      aria-label={`${line.name} qatorini o‘chirish`} onClick={() => removeLine(line.key)}>
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, fontSize: 13 }}>
          <span>Hozir yasash mumkin: <strong data-testid="bundle-form-buildable">{buildable}</strong> ta</span>
          {showCost && (
            <span>Bitta to‘plam asl narxi: <strong data-testid="bundle-form-cost">
              {cost == null ? '—' : formatMoney(cost / 100, currency)}
            </strong></span>
          )}
        </div>

        <div>
          <label style={label} htmlFor="bundle-note">Izoh</label>
          <input id="bundle-note" className="input-field" value={form.note} maxLength={255}
            placeholder="Masalan: yangi yil sovg‘asi" onChange={event => set('note', event.target.value)} />
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={form.isActive} onChange={event => set('isActive', event.target.checked)} />
          Amalda (to‘xtatilgan tarkib bilan to‘plam yig‘ilmaydi)
        </label>

        {row && (
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12.5 }}>
            Tarkibni o‘zgartirsangiz, shu to‘plamning saqlangan qoralamalari yakunlanmaydi: ularni ochib,
            yangi tarkibni ko‘rib, qaytadan saqlash kerak. Yakunlangan hujjatlar o‘zgarmaydi.
          </p>
        )}

        {problem && <div role="alert" style={{ color: 'var(--accent-rose)', fontSize: 13 }}>{problem}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saqlanmoqda…' : 'Saqlash'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
