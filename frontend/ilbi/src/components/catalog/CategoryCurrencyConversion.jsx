import React, { useState } from 'react';
import { AlertTriangle, ArrowRightLeft } from 'lucide-react';
import { catalogApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../context/ConfirmContext';
import { formatNumber, formatUSD, formatUZS } from '../../utils/displayFormat';

const money = (value, currency) => (currency === 'USD' ? formatUSD(value) : formatUZS(value));

/**
 * Moves a top-level category with all its goods to the other currency at a rate the owner types.
 * The plain "Valyuta" field cannot change once goods have stock or history; this recalculates
 * prices, batch and stock cost, movements and price history on the server, in one step.
 */
export default function CategoryCurrencyConversion({ category, onDone }) {
  const toast = useToast();
  const confirm = useConfirm();
  const target = category.currency === 'USD' ? 'UZS' : 'USD';
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changeRate = (value) => {
    setRate(value);
    setPreview(null);
    setError('');
  };

  const handlePreview = async () => {
    if (!rate.trim()) {
      setError('Kursni kiriting, masalan 12 050');
      return;
    }
    setBusy(true);
    setError('');
    try {
      setPreview(await catalogApi.previewCurrencyConversion(category.id, { currency: target, rate: rate.trim() }));
    } catch (err) {
      setPreview(null);
      setError(err.message || 'Hisoblab bo‘lmadi');
    } finally {
      setBusy(false);
    }
  };

  const handleConvert = async () => {
    if (!preview || preview.blockers?.length) return;
    const isConfirmed = await confirm({
      title: 'Valyutani almashtirish',
      message: `«${category.name}» dagi ${preview.variants} ta tovar ${preview.from} dan ${preview.to} ga o‘tadi (1 USD = ${formatNumber(preview.rate)} UZS). Narxlar, asl narxlar, ombor qiymati va narx tarixi shu kurs bilan qayta hisoblanadi. Davom etasizmi?`,
      confirmText: 'O‘tkazish',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
    if (!isConfirmed) return;
    setBusy(true);
    try {
      const result = await catalogApi.convertCategoryCurrency(category.id, {
        currency: target,
        rate: preview.rate,
        expected_variants: preview.variants,
        reason: reason.trim(),
      });
      toast.success(`${result.variants} ta tovar ${result.to} ga o‘tkazildi`);
      setPreview(null);
      setRate('');
      setReason('');
      onDone?.(result);
    } catch (err) {
      setError(err.message || 'Valyutani almashtirib bo‘lmadi');
    } finally {
      setBusy(false);
    }
  };

  const blocked = Boolean(preview?.blockers?.length);

  return (
    <div
      data-testid="category-currency-conversion"
      style={{
        marginTop: 4,
        padding: 12,
        borderRadius: 10,
        border: '1px dashed rgba(245, 158, 11, 0.45)',
        background: 'rgba(245, 158, 11, 0.05)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700 }}>
        <ArrowRightLeft size={14} />
        <span>Valyutani almashtirish: {category.currency} → {target}</span>
      </div>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
        Qoldig‘i yoki tarixi bor kategoriyada valyutani oddiy tahrir bilan o‘zgartirib bo‘lmaydi. Bu yerda barcha
        tovarlarning narxi, asl narxi va ombor qiymati siz yozgan kurs bilan qayta hisoblanadi. Sotilgan tovarlar bo‘lsa,
        o‘tkazish rad etiladi.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
        <div>
          <label htmlFor="category-conversion-rate" style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
            Kurs: 1 USD = ? UZS
          </label>
          <input
            id="category-conversion-rate"
            type="text"
            inputMode="decimal"
            value={rate}
            onChange={(e) => changeRate(e.target.value)}
            className="input-field"
            placeholder="Masalan: 12 050"
          />
        </div>
        <div>
          <label htmlFor="category-conversion-reason" style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
            Sabab (ixtiyoriy)
          </label>
          <input
            id="category-conversion-reason"
            type="text"
            maxLength={255}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="input-field"
            placeholder="Masalan: so‘mda sotamiz"
          />
        </div>
        <button type="button" onClick={handlePreview} disabled={busy} className="btn btn-secondary" style={{ fontSize: 12, padding: '6px 12px' }}>
          {busy && !preview ? 'Hisoblanmoqda...' : 'Hisoblab ko‘rish'}
        </button>
      </div>

      {error && (
        <div role="alert" style={{ fontSize: 12, color: 'var(--accent-rose)' }}>
          {error}
        </div>
      )}

      {preview && (
        <div data-testid="category-conversion-preview" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <span>Tovarlar: <strong>{preview.variants}</strong></span>
            <span>Qoldig‘i bor: <strong>{preview.in_stock}</strong> ({formatNumber(preview.quantity)} dona)</span>
            {preview.stock_value !== undefined && (
              <span>
                Ombor qiymati (asl narxda): <strong>{money(preview.stock_value, preview.from)}</strong> →{' '}
                <strong>{money(preview.stock_value_after, preview.to)}</strong>
              </span>
            )}
          </div>
          {preview.examples?.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                  <th style={{ padding: '4px 0', fontWeight: 600 }}>Masalan</th>
                  <th style={{ padding: '4px 0', fontWeight: 600 }}>Hozir</th>
                  <th style={{ padding: '4px 0', fontWeight: 600 }}>Keyin</th>
                </tr>
              </thead>
              <tbody>
                {preview.examples.map((row) => (
                  <tr key={row.name}>
                    <td style={{ padding: '3px 0' }}>{row.name}</td>
                    <td style={{ padding: '3px 0' }}>{money(row.price, preview.from)}</td>
                    <td style={{ padding: '3px 0', fontWeight: 600 }}>{money(row.price_after, preview.to)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {blocked && (
            <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 4, color: 'var(--accent-rose)' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                <AlertTriangle size={13} /> O‘tkazib bo‘lmaydi: bu tovarlarning puli boshqa yozuvlarga bog‘langan
              </span>
              {preview.blockers.map((row) => (
                <span key={row.reason}>
                  {row.count} ta {row.reason}: {row.examples.join(', ')}
                </span>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={handleConvert}
              disabled={busy || blocked || preview.variants === 0}
              className="btn btn-primary"
              style={{ fontSize: 12, padding: '6px 14px' }}
            >
              {busy ? 'O‘tkazilmoqda...' : `${preview.variants} ta tovarni ${preview.to} ga o‘tkazish`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
