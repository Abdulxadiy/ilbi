import { useEffect, useMemo, useState } from 'react';
import { Barcode, Info, Package, Scale } from 'lucide-react';
import Modal from './Modal';
import CustomSelect from './CustomSelect';
import { cardsApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { SEASONS, cardPayload, cardProblems, formFromCard, packLabel } from '../../utils/variantCard';

// The extended product card (F-28, F-14, F-07): more barcodes, article, season, marking,
// pack, bank-transfer price and the scale's PLU. Read-only without "Mahsulotni tahrirlash".
export default function VariantCardModal({ variant, canEdit, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  useEffect(() => {
    let active = true;
    cardsApi.get(variant.id)
      .then((card) => { if (active) setForm(formFromCard(card)); })
      .catch((err) => { if (active) setError(err.message || 'Kartani o‘qib bo‘lmadi.'); });
    return () => { active = false; };
  }, [variant.id]);

  const problems = useMemo(() => (form ? cardProblems(form, variant) : []), [form, variant]);
  const name = `${variant.product_name || ''}${variant.name && variant.name !== 'Standart' ? ` (${variant.name})` : ''}`;
  const weighable = variant.unit === 'kg';

  const save = async () => {
    if (busy || problems.length) return;
    setBusy(true);
    try {
      const card = await cardsApi.update(variant.id, cardPayload(form));
      setForm(formFromCard(card));
      toast.success('Tovar kartasi saqlandi');
      onSaved?.(card);
      onClose();
    } catch (err) {
      toast.error(err.message || 'Saqlab bo‘lmadi.');
    } finally {
      setBusy(false);
    }
  };

  const field = { display: 'flex', flexDirection: 'column', gap: 6 };
  const label = { fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' };
  const hint = { fontSize: 11, color: 'var(--text-muted)' };

  return (
    <Modal isOpen onClose={onClose} title={`Tovar kartasi: ${name}`} maxWidth={720}>
      <div data-testid="variant-card-modal" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && <div className="alert alert-danger">{error}</div>}
        {!form && !error && <div style={hint}>Yuklanmoqda…</div>}
        {form && (
          <fieldset disabled={!canEdit || busy} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <label style={field}>
                <span style={label}>Artikul</span>
                <input className="form-input" value={form.article} maxLength={64} onChange={(e) => set('article', e.target.value)} placeholder="Ta’minotchi kodi" />
              </label>
              <div style={field}>
                <span style={label}>Mavsum</span>
                <CustomSelect value={form.season} onChange={(value) => set('season', value)} options={SEASONS} title="Mavsum" disabled={!canEdit || busy} fullWidth />
              </div>
              <label style={field}>
                <span style={label}>O‘tkazma narxi (UZS)</span>
                <input className="form-input" inputMode="decimal" value={form.price_transfer} onChange={(e) => set('price_transfer', e.target.value.replace(',', '.'))} placeholder="Bo‘sh: oddiy narx" />
                <span style={hint}>Kassada «O‘tkazma narxi» yoqilganda shu narx qo‘yiladi.</span>
              </label>
            </div>

            <label style={field}>
              <span style={{ ...label, display: 'flex', alignItems: 'center', gap: 6 }}><Barcode size={14} /> Qo‘shimcha shtrix-kodlar</span>
              <textarea
                className="form-input"
                rows={3}
                value={form.barcodes}
                onChange={(e) => set('barcodes', e.target.value)}
                placeholder="Har qatorga bitta kod. Skaner bilan ketma-ket o‘qitish mumkin."
                data-testid="variant-card-barcodes"
              />
              <span style={hint}>
                Asosiy shtrix-kod: {variant.barcode || 'yo‘q'}. Kassa, qidiruv va inventarizatsiya bu kodlarni ham taniydi (20 tagacha).
              </span>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <label style={field}>
                <span style={{ ...label, display: 'flex', alignItems: 'center', gap: 6 }}><Package size={14} /> Qadoq nomi</span>
                <input className="form-input" value={form.pack_name} maxLength={30} onChange={(e) => set('pack_name', e.target.value)} placeholder="masalan: quti" />
              </label>
              <label style={field}>
                <span style={label}>Qadoqda nechta {variant.unit || 'dona'}</span>
                <input className="form-input" inputMode="decimal" value={form.pack_size} onChange={(e) => set('pack_size', e.target.value.replace(',', '.'))} placeholder="masalan: 12" />
                {packLabel({ pack_name: form.pack_name, pack_size: form.pack_size }) && (
                  <span style={hint}>Kirimda «{packLabel({ pack_name: form.pack_name, pack_size: form.pack_size })}» bilan sanash mumkin.</span>
                )}
              </label>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                <input type="checkbox" checked={form.is_marked} onChange={(e) => set('is_marked', e.target.checked)} />
                Markirovkalanadigan tovar
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, opacity: weighable ? 1 : 0.6 }} title={weighable ? '' : 'Faqat kilogrammda sotiladigan tovar'}>
                <input type="checkbox" checked={form.is_weighted} disabled={!weighable && !form.is_weighted} onChange={(e) => set('is_weighted', e.target.checked)} data-testid="variant-card-weighted" />
                <Scale size={14} /> Tarozida tortiladi
              </label>
              {form.is_weighted && (
                <label style={{ ...field, width: 160 }}>
                  <span style={label}>PLU raqami</span>
                  <input className="form-input" inputMode="numeric" value={form.plu} onChange={(e) => set('plu', e.target.value.replace(/\D/g, ''))} data-testid="variant-card-plu" />
                </label>
              )}
            </div>
            {!weighable && (
              <div style={{ ...hint, display: 'flex', gap: 6 }}><Info size={13} /> Tarozi belgisi faqat kilogrammda sotiladigan tovarga qo‘yiladi.</div>
            )}
          </fieldset>
        )}

        {problems.length > 0 && canEdit && (
          <ul className="alert alert-warning" style={{ margin: 0, paddingLeft: 24 }} data-testid="variant-card-problems">
            {problems.map((problem) => <li key={problem}>{problem}</li>)}
          </ul>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{canEdit ? 'Bekor qilish' : 'Yopish'}</button>
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={save} disabled={!form || busy || problems.length > 0}>
              {busy ? 'Saqlanmoqda…' : 'Saqlash'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
