import React, { useEffect, useId, useState } from 'react';
import { Download, Save, Scale } from 'lucide-react';
import { cardsApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useOwnerRights } from '../../hooks/useOwnerRights';
import { downloadFile } from '../../utils/downloadFile';
import { parsePrefixes, scaleBarcode } from '../../utils/variantCard';
import { formatNumber } from '../../utils/displayFormat';

// Label scales (F-07): which barcodes a scale prints, and the PLU list to load into it.
// A weighed product gets its PLU on its product card (Katalog → Karta).
export default function ScaleSettings() {
  const toast = useToast();
  // The owner, or the owner's deputy (o‘rinbosar) in the open shop.
  const { actsAsOwner: isOwner } = useOwnerRights();
  const prefixId = useId();
  const lengthId = useId();
  const [scale, setScale] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [prefixes, setPrefixes] = useState(null);
  const [codeLength, setCodeLength] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    cardsApi.scale()
      .then((result) => { if (active) { setScale(result); setLoadError(''); } })
      .catch((error) => { if (active) setLoadError(error.message || 'Tarozi sozlamasini yuklab bo‘lmadi.'); });
    return () => { active = false; };
  }, []);

  const savedPrefixes = scale ? scale.prefixes.join(', ') : '';
  const prefixText = prefixes ?? savedPrefixes;
  const length = codeLength ?? scale?.code_length ?? 5;
  const parsed = parsePrefixes(prefixText);
  const problem = parsed === null ? 'Prefiks ikki raqam: masalan 20 yoki 20, 21.' : '';
  const changed = scale && !problem && (parsed.join(',') !== scale.prefixes.join(',') || length !== scale.code_length);
  const canManage = Boolean(scale?.can_manage);
  const sample = parsed?.length && scale?.items?.length ? scaleBarcode(parsed[0], length, scale.items[0].plu, 1250) : '';

  const save = async () => {
    setSaving(true);
    try {
      const result = await cardsApi.updateScale({ prefixes: parsed.join(','), code_length: length });
      setScale(result);
      setPrefixes(null);
      setCodeLength(null);
      toast.success('Tarozi sozlamasi saqlandi.');
    } catch (error) {
      toast.error(error.message || 'Sozlamani saqlab bo‘lmadi.');
    } finally {
      setSaving(false);
    }
  };

  const download = async (turi) => {
    try {
      const blob = await cardsApi.exportScale(turi);
      downloadFile(blob, turi === 'csv' ? 'ilbi-tarozi-plu.csv' : 'ilbi-tarozi-plu.xlsx');
    } catch (error) {
      toast.error(error.message || 'Faylni yuklab bo‘lmadi.');
    }
  };

  return (
    <div className="glass-card" data-testid="scale-settings" data-search-anchor="services-scale" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <Scale size={20} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: 2 }} />
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>Tarozi (vaznli tovarlar)</h3>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
            Yorliq chiqaradigan tarozi tovar raqami (PLU) va og‘irlikni EAN-13 shtrix-kodga yozadi. Tarozidagi prefiksni
            (odatda 20–29) va PLU uzunligini shu yerga kiriting — kassa bunday kodni o‘qib, tovarni og‘irligi bilan
            savatga qo‘shadi. Tovarga PLU Katalogdagi «Karta» tugmasidan beriladi. Prefiks bo‘sh bo‘lsa, kassa tarozi
            kodlarini o‘qimaydi.
          </div>
        </div>
      </div>

      {loadError ? (
        <div role="alert" style={{ fontSize: 13, color: 'var(--accent-rose)' }}>{loadError}</div>
      ) : !scale ? (
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Yuklanmoqda...</div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
            <label htmlFor={prefixId} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text-secondary)' }}>
              Prefikslar
              <input
                id={prefixId}
                className="input-field"
                value={prefixText}
                disabled={!canManage || saving}
                aria-invalid={Boolean(problem)}
                placeholder="20, 21"
                onChange={(event) => setPrefixes(event.target.value)}
                style={{ width: 160 }}
              />
            </label>
            <label htmlFor={lengthId} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text-secondary)' }}>
              PLU uzunligi
              <select
                id={lengthId}
                className="input-field"
                value={length}
                disabled={!canManage || saving}
                onChange={(event) => setCodeLength(Number(event.target.value))}
                style={{ width: 200 }}
              >
                <option value={4}>4 raqam (og‘irlik 6 raqam)</option>
                <option value={5}>5 raqam (og‘irlik 5 raqam)</option>
                <option value={6}>6 raqam (og‘irlik 4 raqam)</option>
              </select>
            </label>
            {canManage && (
              <button type="button" className="btn btn-primary" disabled={!changed || saving} onClick={save}
                style={{ padding: '10px 24px', fontSize: 14, fontWeight: 700 }}>
                <Save size={16} />
                <span>{saving ? 'Saqlanmoqda...' : 'Saqlash'}</span>
              </button>
            )}
          </div>
          {problem && <div role="alert" style={{ fontSize: 12.5, color: 'var(--accent-rose)' }}>{problem}</div>}
          {sample && (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Namuna: PLU {scale.items[0].plu}, 1,250 kg → <code data-testid="scale-sample">{sample}</code>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>Tarozidagi tovarlar: {scale.items.length}</strong>
            {isOwner && scale.items.length > 0 && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => download('xlsx')}><Download size={15} /> Excel</button>
                <button type="button" className="btn btn-secondary" onClick={() => download('csv')}><Download size={15} /> CSV (tarozi dasturi uchun)</button>
              </div>
            )}
          </div>
          {scale.items.length > 0 && (
            <div className="table-container" style={{ maxHeight: 280, overflow: 'auto' }}>
              <table className="data-table" data-testid="scale-items">
                <thead><tr><th>PLU</th><th>Tovar</th><th style={{ textAlign: 'right' }}>Narx (1 kg)</th></tr></thead>
                <tbody>
                  {scale.items.map((item) => (
                    <tr key={item.variant}>
                      <td>{item.plu}</td>
                      <td>{item.name}</td>
                      <td style={{ textAlign: 'right' }}>{formatNumber(item.price)} {item.currency}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!canManage && (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Sozlamani faqat do‘kon sozlamalarini boshqarish huquqi bor xodim o‘zgartiradi.
            </div>
          )}
        </>
      )}
    </div>
  );
}
